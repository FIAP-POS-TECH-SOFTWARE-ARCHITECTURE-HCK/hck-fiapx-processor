import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromBuffer, type Entry } from "yauzl";
import { EmpacotadorZip } from "./empacotador-zip";

/** Nomes das entradas de um zip em memória. */
const entradasDo = (zip: Buffer): Promise<string[]> =>
	new Promise((resolve, reject) => {
		fromBuffer(zip, { lazyEntries: true }, (erro, arquivo) => {
			if (erro) return reject(erro);
			const nomes: string[] = [];
			arquivo.on("entry", (entrada: Entry) => {
				nomes.push(entrada.fileName);
				arquivo.readEntry();
			});
			arquivo.on("end", () => resolve(nomes));
			arquivo.on("error", reject);
			arquivo.readEntry();
		});
	});

describe("EmpacotadorZip", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "zip-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("envia um zip com os frames na raiz e a metadata de quantidade", async () => {
		const frames = ["frame_0001.png", "frame_0002.png", "frame_0003.png"].map((nome) => join(dir, nome));
		await Promise.all(frames.map((frame, i) => writeFile(frame, `png ${i}`)));
		const s3 = new S3Client({ region: "us-east-1" });
		let enviado: PutObjectCommand["input"] | undefined;
		jest.spyOn(s3, "send").mockImplementation((async (comando: PutObjectCommand) => {
			enviado = comando.input;
			return {};
		}) as never);

		const { tamanhoBytes } = await new EmpacotadorZip(s3).enviar("bucket", frames, "zips/u/v.zip");

		expect(enviado).toMatchObject({
			Bucket: "bucket",
			Key: "zips/u/v.zip",
			ContentType: "application/zip",
			Metadata: { "quantidade-frames": "3" },
		});
		const corpo = Buffer.from(enviado!.Body as Uint8Array);
		expect(tamanhoBytes).toBe(corpo.length);
		expect(await entradasDo(corpo)).toEqual(["frame_0001.png", "frame_0002.png", "frame_0003.png"]);
	});

	it("mantém os frames na ordem do vídeo, mesmo com tamanhos diferentes", async () => {
		// Arquivos de tamanhos variados terminam o stat fora de ordem quando lidos em paralelo.
		const nomes = Array.from({ length: 40 }, (_, i) => `frame_${String(i + 1).padStart(4, "0")}.png`);
		const frames = nomes.map((nome) => join(dir, nome));
		await Promise.all(frames.map((frame, i) => writeFile(frame, Buffer.alloc(1000 + (i % 7) * 50_000, i))));
		const s3 = new S3Client({ region: "us-east-1" });
		let corpo: Buffer | undefined;
		jest.spyOn(s3, "send").mockImplementation((async (comando: PutObjectCommand) => {
			corpo = Buffer.from(comando.input.Body as Uint8Array);
			return {};
		}) as never);

		await new EmpacotadorZip(s3).enviar("bucket", frames, "zips/u/v.zip");

		expect(await entradasDo(corpo!)).toEqual(nomes);
	});

	it("frame que não existe aborta o envio", async () => {
		const s3 = new S3Client({ region: "us-east-1" });
		jest.spyOn(s3, "send").mockResolvedValue({} as never);

		await expect(new EmpacotadorZip(s3).enviar("bucket", [join(dir, "nao-existe.png")], "zips/u/v.zip")).rejects.toThrow();
	});
});
