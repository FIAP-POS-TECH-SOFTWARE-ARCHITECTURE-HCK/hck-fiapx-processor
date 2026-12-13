import { RedisContainer, StartedRedisContainer } from "@testcontainers/redis";

export const IMAGEM_REDIS = "redis:7-alpine";

/** Sobe um Redis descartável e exporta REDIS_URL para o processo de teste. */
export async function iniciarRedis(): Promise<StartedRedisContainer> {
	const container = await new RedisContainer(IMAGEM_REDIS).start();
	process.env.REDIS_URL = container.getConnectionUrl();
	return container;
}
