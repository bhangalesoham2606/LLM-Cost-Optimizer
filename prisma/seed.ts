/**
 * Prisma seed script — creates initial test users, hashed API keys, and default optimizer config.
 * Run with: npm run db:seed
 */
import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';

const prisma = new PrismaClient();

function generateApiKey(): string {
  return `llmopt_${crypto.randomBytes(24).toString('hex')}`;
}

function hashApiKey(apiKey: string): string {
  return crypto.createHash('sha256').update(apiKey.trim()).digest('hex');
}

function getKeyPrefix(apiKey: string): string {
  return `${apiKey.slice(0, 11)}...${apiKey.slice(-4)}`;
}

async function main(): Promise<void> {
  console.log('🌱 Seeding database...');

  await prisma.optimizerConfig.upsert({
    where: { id: 'default' },
    update: {},
    create: {
      id: 'default',
      exactCacheEnabled: true,
      semanticCacheEnabled: true,
      cacheTtlSeconds: 3600,
      semanticTtlSeconds: 86400,
      similarityThreshold: 0.85,
      defaultStrategy: 'balanced',
      disabledProviders: [],
    },
  });

  const users = [
    { email: 'admin@example.com', name: 'Platform Admin', role: 'admin' },
    { email: 'developer@example.com', name: 'Lead Developer', role: 'developer' },
    { email: 'test@example.com', name: 'Test User', role: 'developer' },
  ];

  for (const userData of users) {
    let user = await prisma.user.findUnique({
      where: { email: userData.email },
    });

    if (!user) {
      const rawKey = generateApiKey();
      user = await prisma.user.create({
        data: {
          email: userData.email,
          name: userData.name,
          role: userData.role,
          apiKey: rawKey,
        },
      });
      console.log(`✅ Created user: ${user.email} → API Key: ${rawKey}`);
    } else {
      console.log(`⏭️  User already exists: ${user.email}`);
    }

    const keyHash = hashApiKey(user.apiKey);
    const existingKey = await prisma.apiKey.findUnique({ where: { keyHash } });
    if (!existingKey) {
      await prisma.apiKey.create({
        data: {
          userId: user.id,
          name: 'Default Key',
          keyHash,
          keyPrefix: getKeyPrefix(user.apiKey),
          permissions: ['generate', 'analytics', 'cache', 'budgets', 'keys'],
        },
      });
    }
  }

  console.log('✅ Seeding complete.');
}

main()
  .catch((err) => {
    console.error('❌ Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
