const { PrismaClient } = require('@prisma/client');

async function main() {
  console.log('⏳ Connecting to PostgreSQL database...');
  const prisma = new PrismaClient();

  for (let i = 1; i <= 30; i++) {
    try {
      await prisma.$connect();
      console.log('✅ PostgreSQL database is connected and ready!');
      await prisma.$disconnect();
      process.exit(0);
    } catch (err) {
      console.log(`Waiting for database (attempt ${i}/30): ${err.message || err}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  console.error('❌ Could not connect to PostgreSQL within 60 seconds.');
  process.exit(1);
}

main();
