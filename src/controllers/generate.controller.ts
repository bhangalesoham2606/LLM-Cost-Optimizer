/**
 * Generate Controller
 *
 * Handles POST /generate requests.
 * Validates input, calls optimizer, persists result, and returns structured response.
 * Supports optional debug mode via request body flag.
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { optimizerService } from '../core/optimizer/optimizer.service';
import { requestService } from '../services/request.service';
import { logger } from '../utils/logger';

// ─── Input Validation Schema ─────────────────────────────────────────────────

const generateSchema = z.object({
  prompt: z
    .string()
    .min(1, 'Prompt cannot be empty')
    .max(32_000, 'Prompt exceeds maximum length of 32,000 characters'),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  userId: z.string().optional(),
  debug: z.boolean().optional().default(false),
});

type GenerateBody = z.infer<typeof generateSchema>;

// ─── Controller ──────────────────────────────────────────────────────────────

export async function generateController(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const parsed = generateSchema.safeParse(request.body);

  if (!parsed.success) {
    reply.code(400).send({
      error: 'VALIDATION_ERROR',
      message: 'Invalid request body',
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const { prompt, priority, debug } = parsed.data as GenerateBody;
  
  // Use the securely authenticated user ID (UUID from DB)
  const userId = request.authenticatedUser?.id;

  if (!userId) {
    reply.code(401).send({ error: 'UNAUTHORIZED', message: 'User context missing' });
    return;
  }

  try {
    const result = await optimizerService.process({ prompt, priority, userId, debug });

    // Persist asynchronously — never block the response
    void requestService.save({ userId, prompt, optimizedPrompt: result.optimizedPrompt, priority, result });

    logger.info(
      {
        userId,
        model: result.modelUsed,
        cacheType: result.cacheType ?? 'none',
        actualCost: result.actualCost,
        savings: result.savings,
        latencyMs: result.latencyMs,
      },
      'Generate request completed',
    );

    const responseBody: Record<string, unknown> = {
      response: result.response,
      modelUsed: result.modelUsed,
      tokensUsed: result.tokensTotal,
      estimatedCost: result.estimatedCost,
      actualCost: result.actualCost,
      savings: result.savings,
      cached: result.cached,
      cacheType: result.cacheType,
      latencyMs: result.latencyMs,
    };

    // Attach debug info when requested
    if (debug && result.debug) {
      responseBody.debug = result.debug;
    }

    reply.code(200).send(responseBody);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    logger.error({ err, userId }, 'Generate request failed');

    reply.code(502).send({
      error: 'PROVIDER_ERROR',
      message: 'Failed to get a response from the LLM provider',
      details: message,
    });
  }
}
