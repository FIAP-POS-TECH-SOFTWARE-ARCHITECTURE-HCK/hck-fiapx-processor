import type { S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import archiver from "archiver";
import { basename } from "node:path";
import { PassThrough } from "node:stream";

const TAMANHO_PARTE = 8 * 1024 * 1024;

/**
 * Monta o zip dos frames em streaming direto para o S3, sem gravar o zip em disco.
 * O upload é multipart: se o processo morre no meio, o objeto nunca fica visível pela metade.
 */
export class EmpacotadorZip {
	constructor(private readonly s3: S3Client) {}

	async enviar(bucket: string, frames: string[], chaveZip: string): Promise<{ tamanhoBytes: number }> {
		// Com stat em paralelo (padrão 4), o archiver grava cada frame quando o stat termina, fora da
		// ordem do vídeo. Um por vez mantém frame_0001, frame_0002... na ordem.
		const arquivo = archiver("zip", { zlib: { level: 6 }, statConcurrency: 1 });
		// O archiver usa o pacote readable-stream; o lib-storage só aceita o Readable do Node.
		const corpo = arquivo.pipe(new PassThrough());
		const upload = new Upload({
			client: this.s3,
			partSize: TAMANHO_PARTE,
			params: {
				Bucket: bucket,
				Key: chaveZip,
				Body: corpo,
				ContentType: "application/zip",
				Metadata: { "quantidade-frames": String(frames.length) },
			},
		});
		// Arquivo ausente vira só "warning" no archiver e o frame some do zip: aqui isso também é erro.
		const falhaArquivo = new Promise<never>((_, rejeitar) => {
			arquivo.on("error", rejeitar);
			arquivo.on("warning", rejeitar);
		});
		for (const frame of frames) arquivo.file(frame, { name: basename(frame) });

		try {
			await Promise.race([Promise.all([upload.done(), arquivo.finalize()]), falhaArquivo]);
		} catch (erro) {
			arquivo.destroy();
			corpo.destroy();
			await upload.abort().catch(() => undefined);
			throw erro;
		}
		return { tamanhoBytes: arquivo.pointer() };
	}
}
