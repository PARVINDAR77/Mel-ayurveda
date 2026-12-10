const { PrismaClient, RoleType, InventoryTxType } = require('@prisma/client');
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

const OFFICIAL_CATALOG = [
  // 1. Skin Care
  {
    name: 'Netex Malam',
    sku: 'MEL-SKN-NETEX-01',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Ointment / Malam (50g)',
    mrpPrice: 650.0,
    sellingPrice: 499.0,
    description: 'Classical Ayurvedic soothing malam for eczema, psoriasis patches, ringworm and itchy fungal skin lesions.',
    ingredients: 'Gandhak, Shuddha Tankan, Yashad Bhasma, Neem Taila, Karanja Taila, Camphor',
    dosageInstructions: 'Clean the affected skin area and apply gently 2 to 3 times daily.',
    initialStock: 150,
  },
  {
    name: 'Sariva Tablet',
    sku: 'MEL-SKN-SARIVA-02',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 850.0,
    sellingPrice: 650.0,
    description: 'Potent Ayurvedic Rakta Shodhaka (blood purifier) that pacifies Pitta dosha and clears chronic skin toxins.',
    ingredients: 'Shuddha Sariva (Anantamool), Manjistha, Khadira, Neem, Chandana',
    dosageInstructions: 'Take 2 tablets twice daily with water after meals.',
    initialStock: 200,
  },
  {
    name: 'Sorsiz Cream',
    sku: 'MEL-SKN-SORCR-03',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Topical Cream (50g)',
    mrpPrice: 750.0,
    sellingPrice: 580.0,
    description: 'Therapeutic anti-scaling herbal cream specifically formulated for plaque psoriasis and dry cracked skin.',
    ingredients: 'Wrightia Tinctoria (Stree Kutaja), Aloe Vera, Bakuchi, Haridra, Coconut Oil',
    dosageInstructions: 'Apply topically on lesions twice daily after bath.',
    initialStock: 180,
  },
  {
    name: 'Sorsiz Tablet',
    sku: 'MEL-SKN-SORTB-04',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 950.0,
    sellingPrice: 750.0,
    description: 'Internal cellular detoxifier and immune-modulator that curbs autoimmune skin flare-ups and scaling.',
    ingredients: 'Khadirarishta Ghan, Manjisthadi Kwath Ghan, Guduchi, Triphala, Kaishore Guggulu',
    dosageInstructions: 'Take 1 to 2 tablets twice daily with lukewarm water.',
    initialStock: 200,
  },
  {
    name: 'Darmacare Syrup',
    sku: 'MEL-SKN-DARMA-05',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Herbal Syrup (200ml)',
    mrpPrice: 600.0,
    sellingPrice: 450.0,
    description: 'Synergistic herbal blood-purifying tonic that clears pimples, allergic dermatitis and imparts a natural glow.',
    ingredients: 'Neem, Chirata, Kalmegh, Haritaki, Bibhitaki, Amalaki, Khadira',
    dosageInstructions: 'Take 15ml syrup with equal parts water twice daily after meals.',
    initialStock: 160,
  },
  {
    name: 'Panchtrit Ghee',
    sku: 'MEL-SKN-PANCH-06',
    categoryName: 'Skin care',
    targetDisease: 'Skin Care',
    dosageForm: 'Medicinal Ghee / Ghrita (100g)',
    mrpPrice: 1100.0,
    sellingPrice: 850.0,
    description: 'Panchatikta Ghrita — Classical Ayurvedic medicated cow ghee prepared with five bitter roots for deep tissue detoxification.',
    ingredients: 'Nimba, Patola, Kantakari, Guduchi, Vasa, Shuddha Ghritham (Pure Cow Ghee)',
    dosageInstructions: 'Take 5g with warm water or milk on an empty stomach in the morning.',
    initialStock: 120,
  },

  // 2. Weight Gain
  {
    name: 'Enerjeet Powder',
    sku: 'MEL-WTG-ENERP-01',
    categoryName: 'Weight Gain',
    targetDisease: 'Weight Gain',
    dosageForm: 'Powder / Churna (200g)',
    mrpPrice: 1450.0,
    sellingPrice: 1150.0,
    description: 'Natural herbal weight and muscle builder rich in adaptogens to increase nutrient absorption and lean mass.',
    ingredients: 'Ashwagandha, Shatavari, Safed Musli, Vidarikand, Gokshura, Yashtimadhu',
    dosageInstructions: 'Mix 1 scoop (10g) in warm full-cream milk twice daily after meals.',
    initialStock: 220,
  },
  {
    name: 'Enerjeet Tablets',
    sku: 'MEL-WTG-ENERT-02',
    categoryName: 'Weight Gain',
    targetDisease: 'Weight Gain',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 900.0,
    sellingPrice: 699.0,
    description: 'Dhatu-nourishing herbal tablets that stimulate Agni (digestive fire) and accelerate healthy weight gain.',
    ingredients: 'Swarna Bhasma, Shuddha Shilajit, Ashwagandha Ghan, Pippali, Chitrak',
    dosageInstructions: 'Take 2 tablets twice daily with milk or water.',
    initialStock: 190,
  },
  {
    name: 'Cal-Vcare Avaleh',
    sku: 'MEL-WTG-CALVC-03',
    categoryName: 'Weight Gain',
    targetDisease: 'Weight Gain',
    dosageForm: 'Avaleh / Herbal Paste (250g)',
    mrpPrice: 1250.0,
    sellingPrice: 950.0,
    description: 'Nutritive rasayana avaleh enriched with natural calcium and organic minerals for bone density and muscle stamina.',
    ingredients: 'Praval Pishti, Mukta Shukti, Shankh Bhasma, Amla Murabba, Draksha, Kesar, Honey',
    dosageInstructions: 'Consume 1 to 2 teaspoons twice daily followed by a glass of lukewarm milk.',
    initialStock: 140,
  },

  // 3. Joint Pain Care
  {
    name: 'Arthex Oil',
    sku: 'MEL-JNT-ARTHX-01',
    categoryName: 'Joint Pain',
    targetDisease: 'Joint Pain',
    dosageForm: 'Therapeutic Oil (100ml)',
    mrpPrice: 850.0,
    sellingPrice: 650.0,
    description: 'Deep-penetrating pain-relieving Ayurvedic taila that alleviates joint stiffness, knee inflammation and arthritis pain.',
    ingredients: 'Mahanarayan Taila, Gandhapura Taila, Nilgiri, Shallaki, Nirgundi, Camphor',
    dosageInstructions: 'Gently massage 5 to 10ml warm oil over affected joints twice daily.',
    initialStock: 250,
  },
  {
    name: 'Artho Amrit Tablets',
    sku: 'MEL-JNT-AMRIT-02',
    categoryName: 'Joint Pain',
    targetDisease: 'Joint Pain',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1100.0,
    sellingPrice: 850.0,
    description: 'Restores synovial joint fluid, protects cartilage from degeneration, and reduces uric acid buildup in joints.',
    ingredients: 'Boswellia Serrata (Shallaki), Yograj Guggulu, Rasna, Ashwagandha, Shuddha Guggulu',
    dosageInstructions: 'Take 2 tablets twice daily with warm water after food.',
    initialStock: 220,
  },

  // 4. Men’s Wellness & Vitality
  {
    name: 'Amrit Plus Tablets',
    sku: 'MEL-MNW-AMRIT-01',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1650.0,
    sellingPrice: 1250.0,
    description: 'Premium Ayurvedic vitality tonic for male energy, reproductive stamina, vigor and physical performance.',
    ingredients: 'Shuddha Shilajit, Safed Musli, Kaunch Beej, Ashwagandha, Swarna Vanga, Gokshura',
    dosageInstructions: 'Take 1 to 2 tablets twice daily with warm milk at bedtime.',
    initialStock: 180,
  },
  {
    name: 'ling Taila',
    sku: 'MEL-MNW-LINGT-02',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Therapeutic Taila (50ml)',
    mrpPrice: 1200.0,
    sellingPrice: 899.0,
    description: 'Traditional Ayurvedic local vitality massage oil formulated with warming herbs to enhance blood circulation.',
    ingredients: 'Jyotishmati, Ashwagandha Taila, Bala, Malkangani, Jaiphal, Til Taila',
    dosageInstructions: 'Apply 4 to 5 drops and massage gently once daily before sleeping.',
    initialStock: 150,
  },
  {
    name: 'Shilajit',
    sku: 'MEL-MNW-SHILA-03',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Pure Resin / Drops (20g)',
    mrpPrice: 1800.0,
    sellingPrice: 1399.0,
    description: '100% Himalayan Shuddha Shilajit containing over 80 trace minerals and 75% Fulvic Acid for supreme cellular stamina.',
    ingredients: 'Purified Himalayan Asphaltum (Shuddha Shilajit)',
    dosageInstructions: 'Dissolve pea-sized resin (300-500mg) in warm water or milk once daily in the morning.',
    initialStock: 210,
  },
  {
    name: 'Inforsiz Tablets',
    sku: 'MEL-MNW-INFOR-04',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1400.0,
    sellingPrice: 1050.0,
    description: 'Potent Rasayana formula that boosts free testosterone, balances endocrine health, and combats chronic lethargy.',
    ingredients: 'Tribulus Terrestris (Gokshura), Tongkat Ali, Vidarikand, Akarkara, Kesar',
    dosageInstructions: 'Take 1 tablet twice daily with water or milk after meals.',
    initialStock: 170,
  },
  {
    name: 'Amrit Prash Avaleh',
    sku: 'MEL-MNW-PRASH-05',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Avaleh / Paste (250g)',
    mrpPrice: 1350.0,
    sellingPrice: 999.0,
    description: 'Ojas-enhancing Ayurvedic Chyawan-style formulation tailored for male physical endurance and rejuvenation.',
    ingredients: 'Amla Pulp, Kesar, Ashwagandha, Shatavari, Pipramul, Pure Cow Ghee, Wild Honey',
    dosageInstructions: 'Take 1 spoon (10g) in the morning and evening with warm milk.',
    initialStock: 160,
  },
  {
    name: 'H.M Horse Taila',
    sku: 'MEL-MNW-HORSE-06',
    categoryName: 'Men’s wellness',
    targetDisease: 'Men’s Wellness',
    dosageForm: 'Therapeutic Taila (50ml)',
    mrpPrice: 1300.0,
    sellingPrice: 950.0,
    description: 'High-potency muscular toning herbal oil enriched with classical Vajikaran herbs and neuro-stimulant oils.',
    ingredients: 'Ashwagandha, Bala, Kesar, Akarkara, Lavanga Taila, Til Taila base',
    dosageInstructions: 'Apply a few drops and massage gently as directed by your Ayurvedic consultant.',
    initialStock: 140,
  },

  // 5. Weight Loss
  {
    name: 'Fibrolax Pawder',
    sku: 'MEL-WTL-FIBRO-01',
    categoryName: 'Weight Loss',
    targetDisease: 'Weight Loss',
    dosageForm: 'Powder / Churna (100g)',
    mrpPrice: 650.0,
    sellingPrice: 480.0,
    description: 'High-fiber digestive detoxifier that flushes visceral fat toxins and curbs midnight overeating.',
    ingredients: 'Isabgol Husk, Triphala, Senna Leaves, Yashtimadhu, Saunf, Ajwain',
    dosageInstructions: 'Mix 1 teaspoon with warm water at bedtime.',
    initialStock: 200,
  },
  {
    name: 'Smartlook Powder',
    sku: 'MEL-WTL-SMART-02',
    categoryName: 'Weight Loss',
    targetDisease: 'Weight Loss',
    dosageForm: 'Slimming Powder (200g)',
    mrpPrice: 1550.0,
    sellingPrice: 1199.0,
    description: 'Metabolic accelerator that burns stubborn abdominal adipose tissue and naturally suppresses sugar cravings.',
    ingredients: 'Garcinia Cambogia (Vrikshamla), Green Coffee Bean, Guggulu, Mustak, Shunti',
    dosageInstructions: 'Take 1 spoon in a glass of warm water 30 minutes before breakfast and dinner.',
    initialStock: 180,
  },
  {
    name: 'Obenew Tablet',
    sku: 'MEL-WTL-OBENE-03',
    categoryName: 'Weight Loss',
    targetDisease: 'Weight Loss',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1200.0,
    sellingPrice: 899.0,
    description: 'Medohar rasayana tablets that break down lipid accumulations, improve sluggish thyroid metabolism and tone the body.',
    ingredients: 'Medohar Guggulu, Triphala Ghan, Vrikshamla, Pippali, Chitrakmool',
    dosageInstructions: 'Take 2 tablets twice daily with warm water 30 minutes before meals.',
    initialStock: 210,
  },

  // 6. Piles / Gas & Acidity
  {
    name: 'Suruchi Powder',
    sku: 'MEL-PLS-SURUC-01',
    categoryName: 'Piles',
    targetDisease: 'Piles / Gas & Acidity',
    dosageForm: 'Churna / Powder (100g)',
    mrpPrice: 550.0,
    sellingPrice: 399.0,
    description: 'Instant digestive and antacid churna that relieves chronic hyperacidity, gas bloating, constipation and indigestion.',
    ingredients: 'Hingvashtak Churna, Avipattikar Churna, Kala Namak, Jeera, Ajwain, Saunf, Pudina',
    dosageInstructions: 'Take 1 teaspoon with warm water after lunch and dinner.',
    initialStock: 240,
  },
  {
    name: 'Arsh Amrit tablet',
    sku: 'MEL-PLS-ARSHM-02',
    categoryName: 'Piles',
    targetDisease: 'Piles / Gas & Acidity',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 950.0,
    sellingPrice: 720.0,
    description: 'Potent classical anorectal healer that shrinks internal and external pile masses, stops bleeding and relieves rectal pain.',
    ingredients: 'Arshoghni Vati, Suran (Jimikand), Kankayan Gutika, Triphala, Nagkesar, Neem Seed',
    dosageInstructions: 'Take 2 tablets twice daily with buttermilk or lukewarm water after food.',
    initialStock: 250,
  },
  {
    name: 'Jatyadi Malam',
    sku: 'MEL-PLS-JATYA-03',
    categoryName: 'Piles',
    targetDisease: 'Piles / Gas & Acidity',
    dosageForm: 'Healing Ointment / Malam (50g)',
    mrpPrice: 500.0,
    sellingPrice: 380.0,
    description: 'Classical Jatyadi healing ointment that provides rapid soothing relief from burning sensations, fissure tears and wounds.',
    ingredients: 'Jati Patra, Neem Patra, Patol, Karanj Beej, Yashtimadhu, Haridra, Shuddha Tuttha, Sesame Oil',
    dosageInstructions: 'Apply locally in the affected anal area before and after bowel movements.',
    initialStock: 260,
  },

  // 7. Alcohol Addiction
  {
    name: 'No More Granules',
    sku: 'MEL-ALC-NOMORE-01',
    categoryName: 'Alcohol Addiction',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Herbal Granules (100g)',
    mrpPrice: 1250.0,
    sellingPrice: 950.0,
    description: 'Natural Ayurvedic anti-craving herbal granules formulated to suppress alcoholic urges, detoxify brain neurotransmitters, and establish natural sobriety.',
    ingredients: 'Kudzu root (Vidarikand), Shankhpushpi, Brahmi, Ashwagandha, Jyotishmati, Yashtimadhu, Tulsi',
    dosageInstructions: 'Take 5g granules twice daily with water or mixed in food/milk.',
    initialStock: 200,
  },
  {
    name: 'Hepcure Tablet',
    sku: 'MEL-ALC-HEPCUR-02',
    categoryName: 'Alcohol Addiction',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Tablets (60 Tabs)',
    mrpPrice: 1100.0,
    sellingPrice: 850.0,
    description: 'High-potency hepato-protective Ayurvedic formulation to repair liver damage, cleanse alcohol toxins, and restore liver function.',
    ingredients: 'Bhumi Amla, Kalmegh, Punarnava, Kutki, Kasani, Bhringraj, Giloy, Sharpunkha',
    dosageInstructions: 'Take 1 to 2 tablets twice daily after meals with water.',
    initialStock: 200,
  },
  {
    name: 'Red & White Tablet',
    sku: 'MEL-ALC-REDWHT-03',
    categoryName: 'Alcohol Addiction',
    targetDisease: 'Alcohol Addiction',
    dosageForm: 'Tablets (60 Tabs / Day-Night Combo)',
    mrpPrice: 1450.0,
    sellingPrice: 1150.0,
    description: 'Synergistic dual-tablet Ayurvedic regimen. Red tablet calms morning alcohol withdrawal anxiety; White tablet soothes the nervous system.',
    ingredients: 'Sarpagandha, Jatamansi, Tagara, Vacha, Shuddha Shilajit, Mukta Bhasma, Brahmi, Shankhpushpi',
    dosageInstructions: 'Take 1 Red Tablet in the morning and 1 White Tablet at night.',
    initialStock: 200,
  },
];

async function main() {
  const isProduction = process.env.NODE_ENV === 'production';
  const seedDemoAccounts = process.env.SEED_DEMO_ACCOUNTS === 'true' || !isProduction;

  console.log(`🌱 Running safe idempotent Melayurveda bootstrap (production=${isProduction})...`);

  // 1. Bootstrap Initial Super Admin ONLY if no SUPER_ADMIN exists yet (never resets existing passwords/status!)
  const superAdminCount = await prisma.user.count({
    where: { role: RoleType.SUPER_ADMIN },
  });

  if (superAdminCount === 0) {
    const adminEmail = (process.env.INITIAL_ADMIN_EMAIL || 'admin@melayurveda.com').toLowerCase();
    const configuredAdminPass = (process.env.INITIAL_ADMIN_PASSWORD || '').trim();
    const isProduction = process.env.NODE_ENV === 'production';

    if (
      isProduction &&
      (!configuredAdminPass ||
        configuredAdminPass.length < 10 ||
        configuredAdminPass === 'Melayurveda@Admin2026!' ||
        configuredAdminPass.startsWith('GENERATE_'))
    ) {
      throw new Error(
        'FATAL SECURITY ERROR: INITIAL_ADMIN_PASSWORD (>=10 chars, non-default) must be set in .env before bootstrapping Super Admin in production.',
      );
    }

    const adminPass = configuredAdminPass || 'Melayurveda@Admin2026!';
    const passwordHash = await hashPassword(adminPass);
    const adminUser = await prisma.user.upsert({
      where: { email: adminEmail },
      update: {},
      create: {
        employeeCode: 'MEL-ADM-001',
        email: adminEmail,
        passwordHash,
        firstName: process.env.INITIAL_ADMIN_FIRST_NAME || 'Executive',
        lastName: process.env.INITIAL_ADMIN_LAST_NAME || 'Admin',
        phoneNumber: process.env.INITIAL_ADMIN_PHONE || '9876543210',
        role: RoleType.SUPER_ADMIN,
        isActive: true,
        isAcceptingLeads: true,
      },
    });
    console.log(`✅ Bootstrapped initial Super Admin: ${adminUser.employeeCode} (${adminUser.email})`);
  } else {
    console.log(`ℹ️ Existing Super Admin(s) found (${superAdminCount}); skipping admin credential bootstrap.`);
  }

  // Demo role personas are strictly dev-only unless SEED_DEMO_ACCOUNTS=true, and NEVER overwrite existing accounts
  if (seedDemoAccounts) {
    const demoPersonas = [
      {
        code: 'MEL-SAL-001',
        email: 'ramesh.patel@melayurveda.com',
        pass: process.env.SEED_SALESPERSON_PASSWORD || 'BrandNewRameshPassword2026!',
        firstName: 'Ramesh',
        lastName: 'Patel',
        phone: '9876543211',
        role: RoleType.SALESPERSON,
      },
      {
        code: 'MEL-APR-001',
        email: 'amit.desai@melayurveda.com',
        pass: process.env.SEED_APPROVAL_PASSWORD || 'ApprovalPassword2026!',
        firstName: 'Amit',
        lastName: 'Desai',
        phone: '9876543212',
        role: RoleType.APPROVAL_OFFICER,
      },
      {
        code: 'MEL-BIL-001',
        email: 'billing@melayurveda.com',
        pass: process.env.SEED_BILLING_PASSWORD || 'Melayurveda@Admin2026!',
        firstName: 'Ram',
        lastName: 'Patel',
        phone: '9876543213',
        role: RoleType.BILLING_EXECUTIVE,
      },
      {
        code: 'MEL-MGT-001',
        email: 'neha.mehta@melayurveda.com',
        pass: process.env.SEED_MANAGEMENT_PASSWORD || 'MgmtPassword2026!',
        firstName: 'Neha',
        lastName: 'Mehta',
        phone: '9876543214',
        role: RoleType.MANAGEMENT,
      },
      {
        code: 'MEL-FLW-001',
        email: 'divya.care@melayurveda.com',
        pass: process.env.SEED_FOLLOWUP_PASSWORD || 'Melayurveda@Admin2026!',
        firstName: 'Divya',
        lastName: 'Patel',
        phone: '9876543215',
        role: RoleType.FOLLOWUP_EXECUTIVE,
      },
      {
        code: 'MEL-REV-001',
        email: 'doctor.review@melayurveda.com',
        pass: process.env.SEED_REVIEWER_PASSWORD || 'Melayurveda@Admin2026!',
        firstName: 'Dr. Sanjay',
        lastName: 'Verma',
        phone: '9876543216',
        role: RoleType.PENDING_REVIEWER,
      },
    ];

    for (const p of demoPersonas) {
      const existing = await prisma.user.findUnique({ where: { email: p.email }, select: { id: true } });
      if (existing) continue;
      const passwordHash = await hashPassword(p.pass);
      const user = await prisma.user.upsert({
        where: { email: p.email },
        update: {},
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
      console.log(`✅ Created missing dev persona: ${user.employeeCode} (${user.email}) -> Role: ${user.role}`);
    }
  }

  // 2. Seed Missing Official Product Catalog & Categories (NEVER overwrite live pricing, GST, or stock!)
  console.log('🌿 Ensuring Official Melayurveda Product Formulations exist (non-destructive)...');
  for (const item of OFFICIAL_CATALOG) {
    const category = await prisma.productCategory.upsert({
      where: { name: item.categoryName },
      update: {},
      create: {
        name: item.categoryName,
        description: `Therapeutic category for ${item.targetDisease}`,
        isActive: true,
      },
    });

    const product = await prisma.product.upsert({
      where: { sku: item.sku },
      update: {},
      create: {
        sku: item.sku,
        name: item.name,
        targetDisease: item.targetDisease,
        dosageForm: item.dosageForm,
        mrpPrice: item.mrpPrice,
        sellingPrice: item.sellingPrice,
        gstRate: 12.0,
        description: item.description,
        ingredients: item.ingredients,
        dosageInstructions: item.dosageInstructions,
        categoryId: category.id,
        isActive: true,
      },
    });

    await prisma.inventory.upsert({
      where: { productId: product.id },
      update: {},
      create: {
        productId: product.id,
        availableQuantity: item.initialStock,
        reservedQuantity: 0,
        lowStockThreshold: 20,
      },
    });
  }
  console.log(`✅ Verified ${OFFICIAL_CATALOG.length} official product formulations without touching live stock/pricing.`);

  // 3. Seed Lead Sources (Core Channels)
  const leadSources = [
    { name: 'Facebook Ads', sourceType: 'FACEBOOK_ADS', description: 'Meta Facebook Lead Generation Ads' },
    { name: 'Instagram Ads', sourceType: 'INSTAGRAM_ADS', description: 'Instagram Sponsored Lead Form Inquiries' },
    { name: 'Google Ads', sourceType: 'GOOGLE_ADS', description: 'Google Search & PMax Inquiries' },
    { name: 'Website Portal', sourceType: 'WEBSITE', description: 'Official Melayurveda Consultation Forms' },
    { name: 'WhatsApp Business', sourceType: 'WHATSAPP', description: 'Direct Inbound WhatsApp Consultations' },
    { name: 'RTO', sourceType: 'RTO', description: 'Return-to-Origin recovery & follow-up leads' },
    { name: 'Reference', sourceType: 'REFERENCE', description: 'Customer, doctor, or family reference leads' },
    { name: 'Resell', sourceType: 'RESELL', description: 'Repeat customer resell & course continuation leads' },
    { name: 'Incoming', sourceType: 'INCOMING', description: 'Direct incoming phone & helpline inquiries' },
    { name: 'Other', sourceType: 'OTHER', description: 'Custom manually entered lead sources' },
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
