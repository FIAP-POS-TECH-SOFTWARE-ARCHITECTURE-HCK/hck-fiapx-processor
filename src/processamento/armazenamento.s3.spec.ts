import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { ArmazenamentoS3 } from "./armazenamento.s3";

const naoEncontrado = () => Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });

function criar() {
	const s3 = new S3Client({ region: "us-east-1" });
	const send = jest.spyOn(s3, "send");
	return { armazenamento: new ArmazenamentoS3(s3), send };
}

describe("ArmazenamentoS3", () => {
	describe("lerOriginal", () => {
		it("decodifica nome e nome do arquivo gravados URL-encoded", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({
				Metadata: {
					email: "maria@exemplo.com",
					nome: encodeURIComponent("Maria Souza"),
					"nome-arquivo": encodeURIComponent("férias na praia.mp4"),
					"correlacao-id": "corr-1",
				},
			} as never);

			const metadados = await armazenamento.lerOriginal("b", "uploads/u/v.mp4");

			expect(metadados).toEqual({
				email: "maria@exemplo.com",
				nome: "Maria Souza",
				nomeArquivo: "férias na praia.mp4",
				correlacaoId: "corr-1",
			});
			expect((send.mock.calls[0][0] as HeadObjectCommand).input).toEqual({ Bucket: "b", Key: "uploads/u/v.mp4" });
		});

		it("valor que não decodifica fica como veio; ausente vira vazio", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({ Metadata: { "nome-arquivo": "100%.mp4" } } as never);

			expect(await armazenamento.lerOriginal("b", "k")).toEqual({ email: "", nome: "", nomeArquivo: "100%.mp4", correlacaoId: "" });
		});

		it("sem metadata nenhuma", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({} as never);

			expect(await armazenamento.lerOriginal("b", "k")).toEqual({ email: "", nome: "", nomeArquivo: "", correlacaoId: "" });
		});

		it("404 vira null; outros erros sobem", async () => {
			const { armazenamento, send } = criar();
			send.mockRejectedValueOnce(naoEncontrado() as never);
			expect(await armazenamento.lerOriginal("b", "k")).toBeNull();

			send.mockRejectedValueOnce(new Error("AccessDenied") as never);
			await expect(armazenamento.lerOriginal("b", "k")).rejects.toThrow("AccessDenied");
		});
	});

	describe("lerZipConcluido", () => {
		it("com a metadata de frames: quantidade e tamanho", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({ Metadata: { "quantidade-frames": "62" }, ContentLength: 2048 } as never);

			expect(await armazenamento.lerZipConcluido("b", "zips/u/v.zip")).toEqual({ quantidadeFrames: 62, tamanhoBytes: 2048 });
		});

		it("sem metadata de frames não conta como pronto", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({ Metadata: {} } as never);

			expect(await armazenamento.lerZipConcluido("b", "z")).toBeNull();
		});

		it("sem tamanho informado vira 0", async () => {
			const { armazenamento, send } = criar();
			send.mockResolvedValue({ Metadata: { "quantidade-frames": "1" } } as never);

			expect(await armazenamento.lerZipConcluido("b", "z")).toEqual({ quantidadeFrames: 1, tamanhoBytes: 0 });
		});

		it("404 vira null; outros erros sobem", async () => {
			const { armazenamento, send } = criar();
			send.mockRejectedValueOnce(Object.assign(new Error("x"), { name: "NoSuchKey" }) as never);
			expect(await armazenamento.lerZipConcluido("b", "z")).toBeNull();

			send.mockRejectedValueOnce(new Error("SlowDown") as never);
			await expect(armazenamento.lerZipConcluido("b", "z")).rejects.toThrow("SlowDown");
		});
	});

	it("baixar grava o conteúdo no destino", async () => {
		const { armazenamento, send } = criar();
		send.mockResolvedValue({ Body: Readable.from([Buffer.from("conteudo")]) } as never);
		const dir = await mkdtemp(join(tmpdir(), "baixar-"));

		await armazenamento.baixar("b", "k", join(dir, "entrada.mp4"));

		expect(await readFile(join(dir, "entrada.mp4"), "utf8")).toBe("conteudo");
		expect((send.mock.calls[0][0] as GetObjectCommand).input).toEqual({ Bucket: "b", Key: "k" });
		await rm(dir, { recursive: true, force: true });
	});

	it("baixar sem corpo falha", async () => {
		const { armazenamento, send } = criar();
		send.mockResolvedValue({} as never);

		await expect(armazenamento.baixar("b", "k", "x")).rejects.toThrow("Objeto sem conteúdo");
	});

	it("apagar", async () => {
		const { armazenamento, send } = criar();
		send.mockResolvedValue({} as never);

		await armazenamento.apagar("b", "k");

		expect((send.mock.calls[0][0] as DeleteObjectCommand).input).toEqual({ Bucket: "b", Key: "k" });
	});
});
