/**
 * Prisma seed script — creates initial test users with API keys.
 * Run with: npm run db:seed
 */
import { PrismaClient } from '@prisma/client';
import crypto from 'crypto';

const prisma = new PrismaClient();

function generateApiKey(): string {
  return `llmopt_${crypto.randomBytes(24).toString('hex')}`;
}

async function main(): Promise<void> {
  console.log('🌱 Seeding database...');

  // Create test users
  const users = [
    { email: 'admin@example.com' },
    { email: 'developer@example.com' },
    { email: 'test@example.com' },
  ];

  for (const userData of users) {
    const existing = await prisma.user.findUnique({
      where: { email: userData.email },
    });

    if (!existing) {
      const user = await prisma.user.create({
        data: {
          email: userData.email,
          apiKey: generateApiKey(),
        },
      });
      console.log(`✅ Created user: ${user.email} → API Key: ${user.apiKey}`);
    } else {
      console.log(`⏭️  User already exists: ${existing.email} → API Key: ${existing.apiKey}`);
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
