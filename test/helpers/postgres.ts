import { PostgreSqlContainer, StartedPostgreSqlContainer } from "@testcontainers/postgresql";

export const IMAGEM_POSTGRES = "postgres:18-alpine";

/** Sobe um Postgres descartável e exporta DATABASE_URL para o processo de teste. */
export async function iniciarPostgres(banco = "fiapx_teste"): Promise<StartedPostgreSqlContainer> {
	const container = await new PostgreSqlContainer(IMAGEM_POSTGRES).withDatabase(banco).start();
	process.env.DATABASE_URL = container.getConnectionUri();
	return container;
}
