import Ajv2020, { ErrorObject, ValidateFunction } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "fs";
import { join } from "path";

export type ResultadoValidacao = { valido: boolean; erros: string[] };

const PASTA_CONTRATOS = join(__dirname, "..", "..", "contratos");
const PASTA_SCHEMAS = join(PASTA_CONTRATOS, "schemas");

const lerJson = <T = object>(...partes: string[]): T => JSON.parse(readFileSync(join(...partes), "utf8")) as T;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);

const tipos = lerJson<string[]>(PASTA_CONTRATOS, "tipos.json");
const validarEnvelopeSchema = ajv.compile(lerJson(PASTA_SCHEMAS, "envelope.schema.json"));
const validarS3Schema = ajv.compile(lerJson(PASTA_SCHEMAS, "s3-evento.schema.json"));
const validadoresPayload = new Map<string, ValidateFunction>(
	tipos.map((tipo) => [tipo, ajv.compile(lerJson(PASTA_SCHEMAS, "payloads", `${tipo}.schema.json`))]),
);

const formatarErros = (erros: ErrorObject[] | null | undefined, prefixo = ""): string[] =>
	(erros ?? []).map((erro) => `${prefixo}${erro.instancePath || "/"} ${erro.message ?? "inválido"}`);

export function validarEnvelope(obj: unknown): ResultadoValidacao {
	if (!validarEnvelopeSchema(obj)) {
		return { valido: false, erros: formatarErros(validarEnvelopeSchema.errors) };
	}
	const evento = obj as { tipo: string; payload: unknown };
	const validarPayload = validadoresPayload.get(evento.tipo) as ValidateFunction;
	if (!validarPayload(evento.payload)) {
		return { valido: false, erros: formatarErros(validarPayload.errors, "/payload") };
	}
	return { valido: true, erros: [] };
}

export function validarEventoS3(obj: unknown): ResultadoValidacao {
	if (!validarS3Schema(obj)) {
		return { valido: false, erros: formatarErros(validarS3Schema.errors) };
	}
	return { valido: true, erros: [] };
}
