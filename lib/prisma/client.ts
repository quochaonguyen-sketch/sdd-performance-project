import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function getNodePrisma() {
  return globalForPrisma.prisma ??= new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });
}

export async function withPrisma<T>(run: (client: PrismaClient) => Promise<T>): Promise<T> {
  if (process.env.SDD_CLOUDFLARE_WORKER !== "1") return run(getNodePrisma());

  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const env = getCloudflareContext().env as CloudflareEnv & { HYPERDRIVE?: { connectionString: string } };
  if (!env.HYPERDRIVE) throw new Error("The HYPERDRIVE binding is required in Cloudflare Workers.");
  // Workers cannot share open database sockets between requests.
  const adapter = new PrismaPg({
    connectionString: env.HYPERDRIVE.connectionString,
    max: 3,
    connectionTimeoutMillis: 5_000,
  });
  const client = new PrismaClient({ adapter, log: ["error"] });
  try {
    return await run(client);
  } finally {
    await client.$disconnect();
  }
}
