import { createHash } from "node:crypto";

/** Namespace fixo dos ids de evento do processor. Trocar o valor muda todos os ids e quebra a deduplicação. */
export const NAMESPACE_EVENTOS = "6f2b9c1e-5d8a-4c3b-9e7f-1a2b3c4d5e6f";

/** UUID v5 (RFC 9562): SHA-1 do namespace + nome, com versão 5 e variante RFC. */
export function uuidV5(nome: string, namespace: string): string {
	const bytesNamespace = Buffer.from(namespace.replace(/-/g, ""), "hex");
	// O UUID v5 é definido com SHA-1 (RFC 9562). Aqui ele só gera um id determinístico para deduplicar eventos,
	// sem papel de segurança; trocar o algoritmo mudaria todos os ids já publicados.
	const hash = createHash("sha1").update(bytesNamespace).update(nome, "utf8").digest(); // NOSONAR
	const bytes = hash.subarray(0, 16);
	bytes[6] = (bytes[6] & 0x0f) | 0x50;
	bytes[8] = (bytes[8] & 0x3f) | 0x80;
	const hex = bytes.toString("hex");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Id determinístico do resultado de um vídeo: republicar `VideoProcessado` ou `VideoFalhou` do mesmo vídeo
 * sai sempre com o mesmo `eventoId`, e o consumidor deduplica.
 */
export function idEvento(videoId: string, tipo: "VideoProcessado" | "VideoFalhou"): string {
	return uuidV5(`${videoId}/${tipo}`, NAMESPACE_EVENTOS);
}
