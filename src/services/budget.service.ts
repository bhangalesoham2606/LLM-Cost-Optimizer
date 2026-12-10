/**
 * Budget Management & Enforcement Service
 *
 * Supports daily, weekly, and monthly budgets scoped per user (and optionally
 * per provider or model), configurable alert thresholds, and backend-enforced
 * hard spending limits.
 */
import { prisma } from '../config/db';
import { logger } from '../utils/logger';

export type BudgetPeriod = 'daily' | 'weekly' | 'monthly';

export class BudgetExceededError extends Error {
  readonly statusCode = 402;
  readonly budgetName: string;
  readonly currentSpendUsd: number;
  readonly limitUsd: number;

  constructor(budgetName: string, currentSpendUsd: number, limitUsd: number) {
    super(
      `Hard spending limit reached for budget "${budgetName}" ($${currentSpendUsd.toFixed(4)} / $${limitUsd.toFixed(2)})`,
    );
    this.name = 'BudgetExceededError';
    this.budgetName = budgetName;
    this.currentSpendUsd = currentSpendUsd;
    this.limitUsd = limitUsd;
  }
}

export function getPeriodStart(period: string, reference = new Date()): Date {
  const d = new Date(reference);
  d.setUTCHours(0, 0, 0, 0);
  if (period === 'weekly') {
    const day = d.getUTCDay();
    const diff = day === 0 ? 6 : day - 1;
    d.setUTCDate(d.getUTCDate() - diff);
  } else if (period === 'monthly') {
    d.setUTCDate(1);
  }
  return d;
}

export class BudgetService {
  async computePeriodSpend(
    userId: string,
    period: string,
    provider?: string | null,
    model?: string | null,
  ): Promise<number> {
    const since = getPeriodStart(period);
    const agg = await prisma.request.aggregate({
      where: {
        userId,
        status: 'success',
        createdAt: { gte: since },
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
      },
      _sum: { cost: true },
    });
    return Number((agg._sum.cost ?? 0).toFixed(6));
  }

  async checkHardLimits(
    userId: string,
    provider?: string,
    model?: string,
  ): Promise<void> {
    const activeBudgets = await prisma.budget.findMany({
      where: {
        userId,
        active: true,
        enforceHardLimit: true,
      },
    });

    for (const budget of activeBudgets) {
      if (budget.provider && provider && budget.provider !== provider) continue;
      if (budget.model && model && budget.model !== model) continue;

      const spend = await this.computePeriodSpend(
        userId,
        budget.period,
        budget.provider,
        budget.model,
      );

      if (spend >= budget.limitUsd) {
        throw new BudgetExceededError(budget.name, spend, budget.limitUsd);
      }
    }
  }

  async evaluateAlerts(
    userId: string,
    provider?: string,
    model?: string,
  ): Promise<void> {
    try {
      const budgets = await prisma.budget.findMany({
        where: { userId, active: true, notificationsEnabled: true },
      });

      for (const budget of budgets) {
        if (budget.provider && provider && budget.provider !== provider) continue;
        if (budget.model && model && budget.model !== model) continue;

        const spend = await this.computePeriodSpend(
          userId,
          budget.period,
          budget.provider,
          budget.model,
        );
        if (budget.limitUsd <= 0) continue;

        const pct = (spend / budget.limitUsd) * 100;
        const periodStart = getPeriodStart(budget.period);

        for (const threshold of budget.alertThresholds) {
          if (pct >= threshold) {
            const existing = await prisma.budgetAlert.findFirst({
              where: {
                budgetId: budget.id,
                thresholdPercent: threshold,
                createdAt: { gte: periodStart },
              },
            });

            if (!existing) {
              await prisma.budgetAlert.create({
                data: {
                  budgetId: budget.id,
                  userId,
                  thresholdPercent: threshold,
                  currentSpendUsd: spend,
                  limitUsd: budget.limitUsd,
                  message: `Budget "${budget.name}" reached ${pct.toFixed(1)}% ($${spend.toFixed(4)} / $${budget.limitUsd.toFixed(2)})`,
                },
              });
            }
          }
        }
      }
    } catch (err) {
      logger.warn({ err, userId }, 'Failed to evaluate budget alerts');
    }
  }

  async listWithUsage(userId: string) {
    const budgets = await prisma.budget.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    return Promise.all(
      budgets.map(async (b) => {
        const currentSpendUsd = await this.computePeriodSpend(
          userId,
          b.period,
          b.provider,
          b.model,
        );
        const utilizationPercent =
          b.limitUsd > 0 ? Number(((currentSpendUsd / b.limitUsd) * 100).toFixed(2)) : 0;
        return {
          ...b,
          currentSpendUsd,
          utilizationPercent,
        };
      }),
    );
  }

  async createBudget(
    userId: string,
    input: {
      name: string;
      period: BudgetPeriod;
      limitUsd: number;
      provider?: string | null;
      model?: string | null;
      alertThresholds?: number[];
      enforceHardLimit?: boolean;
      notificationsEnabled?: boolean;
    },
  ) {
    return prisma.budget.create({
      data: {
        userId,
        name: input.name,
        period: input.period,
        limitUsd: input.limitUsd,
        provider: input.provider || null,
        model: input.model || null,
        alertThresholds: input.alertThresholds ?? [50, 75, 90, 100],
        enforceHardLimit: input.enforceHardLimit ?? false,
        notificationsEnabled: input.notificationsEnabled ?? true,
      },
    });
  }

  async updateBudget(
    id: string,
    userId: string,
    patch: Partial<{
      name: string;
      period: BudgetPeriod;
      limitUsd: number;
      enforceHardLimit: boolean;
      notificationsEnabled: boolean;
      active: boolean;
      alertThresholds: number[];
    }>,
  ) {
    const existing = await prisma.budget.findFirst({ where: { id, userId } });
    if (!existing) return null;
    return prisma.budget.update({
      where: { id },
      data: patch,
    });
  }

  async deleteBudget(id: string, userId: string): Promise<boolean> {
    const res = await prisma.budget.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  async listAlerts(userId: string, limit = 50) {
    return prisma.budgetAlert.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { budget: { select: { name: true, period: true } } },
    });
  }

  async acknowledgeAlert(id: string, userId: string): Promise<boolean> {
    const res = await prisma.budgetAlert.updateMany({
      where: { id, userId },
      data: { acknowledged: true },
    });
    return res.count > 0;
  }
}

export const budgetService = new BudgetService();
