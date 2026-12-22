import { PrismaClient, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password, ADMIN_NAME: name } = process.env;
  if (!password?.trim() || password.trim() === 'replace-before-seeding') {
    throw new Error('Set ADMIN_PASSWORD to a private password before seeding.');
  }
  if (!email?.trim() || !name?.trim()) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_NAME before seeding.');
  }
  console.log('Seeding database...');
  
  // Überprüfen, ob bereits ein Admin-Konto existiert
  const adminExists = await prisma.user.findFirst({
    where: {
      role: Role.ADMIN
    }
  });

  if (!adminExists) {
    console.log('Creating default admin account...');
    
    // Passwort hashen
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);
    
    // Admin-Konto erstellen
    await prisma.user.create({
      data: {
        email,
        passwordHash: hashedPassword,
        name,
        role: Role.ADMIN
      }
    });
    
    console.log(`Admin account created with email: ${email}`);
  } else {
    console.log('Admin account already exists, skipping creation');
  }
  
  console.log('Seeding completed');
}

main()
  .catch((e) => {
    console.error('Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
