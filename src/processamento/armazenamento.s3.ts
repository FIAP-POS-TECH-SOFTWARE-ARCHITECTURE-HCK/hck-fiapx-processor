import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { createWriteStream } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type MetadadosOriginal = { email: string; nome: string; nomeArquivo: string; correlacaoId: string };
export type ZipConcluido = { quantidadeFrames: number; tamanhoBytes: number };

const ehNaoEncontrado = (erro: unknown): boolean => {
	const e = erro as { name?: string; $metadata?: { httpStatusCode?: number } };
	return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
};

/** O video-service grava nome e nome do arquivo URL-encoded (metadata do S3 só aceita ASCII). */
const decodificar = (valor: string | undefined): string => {
	if (!valor) return "";
	try {
		return decodeURIComponent(valor);
	} catch {
		return valor;
	}
};

/** Acesso ao bucket de vídeos: original em `uploads/`, resultado em `zips/`. */
export class ArmazenamentoS3 {
	constructor(private readonly s3: S3Client) {}

	/** Metadata do original gravada no upload, ou null se o objeto não existe mais (excluído ou expirado). */
	async lerOriginal(bucket: string, chave: string): Promise<MetadadosOriginal | null> {
		try {
			const { Metadata = {} } = await this.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: chave }));
			return {
				email: Metadata.email ?? "",
				nome: decodificar(Metadata.nome),
				nomeArquivo: decodificar(Metadata["nome-arquivo"]),
				correlacaoId: Metadata["correlacao-id"] ?? "",
			};
		} catch (erro) {
			if (ehNaoEncontrado(erro)) return null;
			throw erro;
		}
	}

	/** O zip só conta como pronto se tem a metadata de frames, gravada junto com o upload completo. */
	async lerZipConcluido(bucket: string, chaveZip: string): Promise<ZipConcluido | null> {
		try {
			const { Metadata = {}, ContentLength } = await this.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: chaveZip }));
			const quantidadeFrames = Number(Metadata["quantidade-frames"]);
			if (!Number.isInteger(quantidadeFrames) || quantidadeFrames < 1) return null;
			return { quantidadeFrames, tamanhoBytes: ContentLength ?? 0 };
		} catch (erro) {
			if (ehNaoEncontrado(erro)) return null;
			throw erro;
		}
	}

	async baixar(bucket: string, chave: string, destino: string): Promise<void> {
		const { Body } = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: chave }));
		if (!Body) throw new Error(`Objeto sem conteúdo: ${chave}`);
		await pipeline(Body as Readable, createWriteStream(destino));
	}

	async apagar(bucket: string, chave: string): Promise<void> {
		await this.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: chave }));
	}
}
