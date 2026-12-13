import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { validarEnvelope, validarEventoS3 } from "./contratos";

const PASTA_CONTRATOS = join(__dirname, "..", "..", "contratos");
const PASTA_EXEMPLOS = join(PASTA_CONTRATOS, "exemplos");
const PASTA_PAYLOADS = join(PASTA_CONTRATOS, "schemas", "payloads");

const lerJson = (caminho: string): any => JSON.parse(readFileSync(caminho, "utf8"));
const tipos: string[] = lerJson(join(PASTA_CONTRATOS, "tipos.json"));
const exemplo = (nome: string): any => lerJson(join(PASTA_EXEMPLOS, nome));

describe("contrato de eventos", () => {
	describe.each(tipos)("exemplo %s", (tipo) => {
		it("é válido contra o envelope e o payload do seu tipo", () => {
			const resultado = validarEnvelope(exemplo(`${tipo}.json`));
			expect(resultado.erros).toEqual([]);
			expect(resultado.valido).toBe(true);
		});
	});

	it("aceita o exemplo de VideoFalhou por tentativas esgotadas", () => {
		expect(validarEnvelope(exemplo("VideoFalhou.esgotou-tentativas.json")).valido).toBe(true);
	});

	it("rejeita envelope com campo extra", () => {
		const evento = { ...exemplo("ProcessamentoIniciado.json"), extra: "x" };
		const resultado = validarEnvelope(evento);
		expect(resultado.valido).toBe(false);
		expect(resultado.erros.length).toBeGreaterThan(0);
	});

	it("aceita payload com campo extra", () => {
		const evento = exemplo("ProcessamentoIniciado.json");
		evento.payload.campoNovo = "produtor mais novo";
		expect(validarEnvelope(evento).valido).toBe(true);
	});

	it("rejeita VideoProcessado com quantidadeFrames 0", () => {
		const evento = exemplo("VideoProcessado.json");
		evento.payload.quantidadeFrames = 0;
		expect(validarEnvelope(evento).valido).toBe(false);
	});

	it("rejeita VideoFalhou com código fora da lista", () => {
		const evento = exemplo("VideoFalhou.json");
		evento.payload.codigo = "QUALQUER";
		expect(validarEnvelope(evento).valido).toBe(false);
	});

	it("rejeita envelope de tipo desconhecido", () => {
		const evento = { ...exemplo("UsuarioExcluido.json"), tipo: "TipoInexistente" };
		expect(validarEnvelope(evento).valido).toBe(false);
	});

	it("rejeita algo que não é objeto", () => {
		expect(validarEnvelope("texto").valido).toBe(false);
		expect(validarEnvelope(null).valido).toBe(false);
	});

	it("tipos.json, schemas de payload e exemplos listam os mesmos tipos", () => {
		const doSchema = readdirSync(PASTA_PAYLOADS)
			.filter((arquivo) => arquivo.endsWith(".schema.json"))
			.map((arquivo) => arquivo.replace(".schema.json", ""))
			.sort();
		const dosExemplos = readdirSync(PASTA_EXEMPLOS)
			.filter((arquivo) => /^[A-Z][A-Za-z]+\.json$/.test(arquivo))
			.map((arquivo) => exemplo(arquivo).tipo)
			.sort();
		const listados = [...tipos].sort();

		expect(doSchema).toEqual(listados);
		expect(dosExemplos).toEqual(listados);
	});

	it("o enum de tipo do envelope é igual a tipos.json", () => {
		const envelope = lerJson(join(PASTA_CONTRATOS, "schemas", "envelope.schema.json"));
		expect([...envelope.properties.tipo.enum].sort()).toEqual([...tipos].sort());
	});

	describe("evento do S3", () => {
		it.each(["s3-object-created.json", "s3-object-created.encoded.json", "s3-test-event.json"])("%s é válido", (arquivo) => {
			const resultado = validarEventoS3(exemplo(arquivo));
			expect(resultado.erros).toEqual([]);
			expect(resultado.valido).toBe(true);
		});

		it("rejeita evento que não é ObjectCreated", () => {
			const evento = exemplo("s3-object-created.json");
			evento.Records[0].eventName = "ObjectRemoved:Delete";
			expect(validarEventoS3(evento).valido).toBe(false);
		});

		it("rejeita Records vazio", () => {
			expect(validarEventoS3({ Records: [] }).valido).toBe(false);
		});
	});
});
