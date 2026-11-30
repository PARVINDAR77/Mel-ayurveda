const { PrismaClient, RoleType } = require('@prisma/client');
const argon2 = require('argon2');

const prisma = new PrismaClient();

async function hashPassword(plainText) {
  return argon2.hash(plainText, {
    type: argon2.argon2id,
    memoryCost: 2 ** 16,
    timeCost: 3,
    parallelism: 4,
  });
}

async function main() {
  console.log('🌱 Seeding initial Melayurveda database...');

  // 1. Seed All Core Role Personas
  const personas = [
    {
      code: 'MEL-ADM-001',
      email: (process.env.INITIAL_ADMIN_EMAIL || 'admin@melayurveda.com').toLowerCase(),
      pass: process.env.INITIAL_ADMIN_PASSWORD || 'Melayurveda@Admin2026!',
      firstName: process.env.INITIAL_ADMIN_FIRST_NAME || 'Executive',
      lastName: process.env.INITIAL_ADMIN_LAST_NAME || 'Admin',
      phone: process.env.INITIAL_ADMIN_PHONE || '9876543210',
      role: RoleType.SUPER_ADMIN,
    },
    {
      code: 'MEL-SAL-001',
      email: 'ramesh.patel@melayurveda.com',
      pass: 'BrandNewRameshPassword2026!',
      firstName: 'Ramesh',
      lastName: 'Patel',
      phone: '9876543211',
      role: RoleType.SALESPERSON,
    },
    {
      code: 'MEL-APR-001',
      email: 'amit.desai@melayurveda.com',
      pass: 'ApprovalPassword2026!',
      firstName: 'Amit',
      lastName: 'Desai',
      phone: '9876543212',
      role: RoleType.APPROVAL_OFFICER,
    },
    {
      code: 'MEL-BIL-001',
      email: 'billing@melayurveda.com',
      pass: 'Melayurveda@Admin2026!',
      firstName: 'Ram',
      lastName: 'Patel',
      phone: '9876543213',
      role: RoleType.BILLING_EXECUTIVE,
    },
    {
      code: 'MEL-MGT-001',
      email: 'neha.mehta@melayurveda.com',
      pass: 'MgmtPassword2026!',
      firstName: 'Neha',
      lastName: 'Mehta',
      phone: '9876543214',
      role: RoleType.MANAGEMENT,
    },
    {
      code: 'MEL-FLW-001',
      email: 'divya.care@melayurveda.com',
      pass: 'Melayurveda@Admin2026!',
      firstName: 'Divya',
      lastName: 'Patel',
      phone: '9876543215',
      role: RoleType.FOLLOWUP_EXECUTIVE,
    },
    {
      code: 'MEL-REV-001',
      email: 'doctor.review@melayurveda.com',
      pass: 'Melayurveda@Admin2026!',
      firstName: 'Dr. Sanjay',
      lastName: 'Verma',
      phone: '9876543216',
      role: RoleType.PENDING_REVIEWER,
    },
  ];

  for (const p of personas) {
    const passwordHash = await hashPassword(p.pass);
    const user = await prisma.user.upsert({
      where: { email: p.email },
      update: {
        passwordHash,
        isActive: true,
      },
      create: {
        employeeCode: p.code,
        email: p.email,
        passwordHash,
        firstName: p.firstName,
        lastName: p.lastName,
        phoneNumber: p.phone,
        role: p.role,
        isActive: true,
        isAcceptingLeads: true,
      },
    });
    console.log(`✅ Seeded persona: ${user.employeeCode} (${user.email}) -> Role: ${user.role}`);
  }

  // 2. Seed Therapeutic Product Categories
  const categories = [
    { name: 'Joint & Bone Health', description: 'Ayurvedic formulations for arthritis, joint mobility, and bone density' },
    { name: 'Digestive & Metabolism', description: 'Classical herbal churna and syrups for gut health and metabolism' },
    { name: 'Immunity & Rejuvenation', description: 'Rasayana preparations, Chyawanprash, and herbal vitality boosters' },
    { name: 'Skin & Hair Wellness', description: 'Pure herbal oils, elixirs, and therapeutic skin treatments' },
    { name: 'Diabetic & Metabolic Balance', description: 'Herbal extracts supporting healthy glycemic regulation' },
  ];

  for (const cat of categories) {
    await prisma.productCategory.upsert({
      where: { name: cat.name },
      update: { description: cat.description },
      create: cat,
    });
  }

  console.log(`✅ Seeded ${categories.length} therapeutic product categories.`);

  // 3. Seed Lead Sources (Core Channels)
  const leadSources = [
    { name: 'Facebook Ads', sourceType: 'FACEBOOK_ADS', description: 'Meta Facebook Lead Generation Ads' },
    { name: 'Instagram Ads', sourceType: 'INSTAGRAM_ADS', description: 'Instagram Sponsored Lead Form Inquiries' },
    { name: 'Google Ads', sourceType: 'GOOGLE_ADS', description: 'Google Search & PMax Inquiries' },
    { name: 'Website Portal', sourceType: 'WEBSITE', description: 'Official Melayurveda Consultation Forms' },
    { name: 'WhatsApp Business', sourceType: 'WHATSAPP', description: 'Direct Inbound WhatsApp Consultations' },
    { name: 'Manual Entry', sourceType: 'MANUAL', description: 'In-clinic and offline executive entries' },
  ];

  for (const src of leadSources) {
    await prisma.leadSource.upsert({
      where: { name: src.name },
      update: { description: src.description },
      create: src,
    });
  }

  console.log(`✅ Seeded ${leadSources.length} standard lead sources.`);
  console.log('✅ Database seeding completed successfully.');
}

main()
  .catch((e) => {
    console.error('Database seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
