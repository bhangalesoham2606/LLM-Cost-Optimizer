/**
 * User module — helpers for user lookup and creation.
 */
import { prisma } from '../../config/db';
import { generateSecureToken } from '../../utils/hash';

export async function findUserByApiKey(apiKey: string) {
  return prisma.user.findUnique({
    where: { apiKey },
    select: { id: true, apiKey: true, email: true, createdAt: true },
  });
}

export async function createUser(email?: string) {
  return prisma.user.create({
    data: {
      apiKey: `llmopt_${generateSecureToken(24)}`,
      email,
    },
  });
}

export async function listUsers(limit = 50) {
  return prisma.user.findMany({
    take: limit,
    orderBy: { createdAt: 'desc' },
    select: { id: true, email: true, apiKey: true, createdAt: true },
  });
}
