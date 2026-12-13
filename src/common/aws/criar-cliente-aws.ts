export type ConfigClienteAws = { region: string; endpoint?: string; forcePathStyle?: boolean };

/**
 * Cria um cliente do AWS SDK v3 com a região de `AWS_REGION` (padrão us-east-1).
 * Com `AWS_ENDPOINT_URL` (MiniStack, só local) aponta o cliente para ele e usa path-style no S3.
 */
export function criarClienteAws<T>(Ctor: new (cfg: ConfigClienteAws) => T): T {
	const endpoint = process.env.AWS_ENDPOINT_URL;
	const cfg: ConfigClienteAws = { region: process.env.AWS_REGION ?? "us-east-1" };
	if (endpoint) {
		cfg.endpoint = endpoint;
		cfg.forcePathStyle = true;
	}
	return new Ctor(cfg);
}
