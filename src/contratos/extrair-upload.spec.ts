import { readFileSync } from "fs";
import { join } from "path";
import { ChaveUploadInvalida, ehEventoDeTesteS3, EventoS3, extrairUpload } from "./extrair-upload";

const PASTA_EXEMPLOS = join(__dirname, "..", "..", "contratos", "exemplos");
const exemplo = (nome: string): any => JSON.parse(readFileSync(join(PASTA_EXEMPLOS, nome), "utf8"));

const USUARIO_ID = "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f";
const VIDEO_ID = "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70";

const eventoComChave = (chave: string): EventoS3 => {
	const evento = exemplo("s3-object-created.json");
	evento.Records[0].s3.object.key = chave;
	return evento;
};

describe("extrairUpload", () => {
	it("extrai bucket, chave, ids, extensão e tamanho do evento", () => {
		expect(extrairUpload(exemplo("s3-object-created.json"))).toEqual([
			{
				bucket: "hck-fiapx-videos-homolog-123456789012",
				chave: `uploads/${USUARIO_ID}/${VIDEO_ID}.mp4`,
				usuarioId: USUARIO_ID,
				videoId: VIDEO_ID,
				extensao: "mp4",
				tamanhoBytes: 1048576,
			},
		]);
	});

	it("decodifica a chave URL-encoded", () => {
		const simples = extrairUpload(exemplo("s3-object-created.json"));
		const codificado = extrairUpload(exemplo("s3-object-created.encoded.json"));
		expect(codificado).toEqual(simples);
	});

	it('decodifica "+" como espaço antes de validar a chave', () => {
		expect(() => extrairUpload(eventoComChave(`uploads/${USUARIO_ID}/${VIDEO_ID}+x.mp4`))).toThrow(
			`uploads/${USUARIO_ID}/${VIDEO_ID} x.mp4`,
		);
	});

	it("devolve um item por record", () => {
		const evento = exemplo("s3-object-created.json");
		const outro = JSON.parse(JSON.stringify(evento.Records[0]));
		outro.s3.object.key = `uploads/${USUARIO_ID}/${VIDEO_ID}.webm`;
		evento.Records.push(outro);
		expect(extrairUpload(evento).map((upload) => upload.extensao)).toEqual(["mp4", "webm"]);
	});

	it("usa tamanho 0 quando o evento não traz size", () => {
		const evento = exemplo("s3-object-created.json");
		delete evento.Records[0].s3.object.size;
		expect(extrairUpload(evento)[0].tamanhoBytes).toBe(0);
	});

	it("lança ChaveUploadInvalida para extensão em maiúsculas (a chave é gerada em minúsculas)", () => {
		expect(() => extrairUpload(eventoComChave(`uploads/${USUARIO_ID}/${VIDEO_ID}.MOV`))).toThrow(ChaveUploadInvalida);
	});

	it("lança ChaveUploadInvalida para chave sem UUID", () => {
		expect(() => extrairUpload(eventoComChave("uploads/abc/def.mp4"))).toThrow(ChaveUploadInvalida);
	});

	it("lança ChaveUploadInvalida para extensão não suportada", () => {
		expect(() => extrairUpload(eventoComChave(`uploads/${USUARIO_ID}/${VIDEO_ID}.exe`))).toThrow(ChaveUploadInvalida);
	});

	it("lança ChaveUploadInvalida para chave fora de uploads/", () => {
		expect(() => extrairUpload(eventoComChave(`zips/${USUARIO_ID}/${VIDEO_ID}.mp4`))).toThrow(ChaveUploadInvalida);
	});

	it("lança ChaveUploadInvalida para chave com codificação quebrada", () => {
		expect(() => extrairUpload(eventoComChave("uploads%E0%A4%A"))).toThrow(ChaveUploadInvalida);
	});

	it("não devolve nada para o evento de teste do S3", () => {
		expect(extrairUpload(exemplo("s3-test-event.json"))).toEqual([]);
	});
});

describe("ehEventoDeTesteS3", () => {
	it("reconhece o s3:TestEvent", () => {
		expect(ehEventoDeTesteS3(exemplo("s3-test-event.json"))).toBe(true);
	});

	it("não confunde ObjectCreated com evento de teste", () => {
		expect(ehEventoDeTesteS3(exemplo("s3-object-created.json"))).toBe(false);
	});
});
