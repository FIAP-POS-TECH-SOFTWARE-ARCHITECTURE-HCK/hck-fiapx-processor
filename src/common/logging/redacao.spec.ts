import { Body, Controller, INestApplication, Module, Post } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Logger, LoggerModule, PinoLogger } from "nestjs-pino";
import { Writable } from "node:stream";
import request from "supertest";
import { configurarApp } from "../../app.setup";
import { opcoesLogger } from "./logger.module";

class Saida extends Writable {
	linhas: string[] = [];
	_write(pedaco: Buffer, _codificacao: string, feito: () => void): void {
		this.linhas.push(pedaco.toString());
		feito();
	}
	get texto(): string {
		return this.linhas.join("");
	}
}

const saida = new Saida();

@Controller("auth")
class ControllerLogin {
	constructor(private readonly logger: PinoLogger) {}

	@Post("login")
	login(@Body() corpo: Record<string, unknown>): { ok: true } {
		this.logger.info({ usuario: { email: corpo.email } }, "tentativa de login");
		return { ok: true };
	}
}

@Module({ imports: [LoggerModule.forRoot(opcoesLogger(saida))], controllers: [ControllerLogin] })
class ModuloTeste {}

describe("redação de dados pessoais no log", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const modulo = await Test.createTestingModule({ imports: [ModuloTeste] }).compile();
		app = configurarApp(modulo.createNestApplication({ bufferLogs: true }));
		app.useLogger(app.get(Logger));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it("não registra e-mail, senha nem token de POST /api/auth/login", async () => {
		await request(app.getHttpServer())
			.post("/api/auth/login")
			.set("authorization", "Bearer token-secreto")
			.set("x-correlation-id", "login-1")
			.send({ email: "maria@exemplo.com", senha: "senha-super-secreta" })
			.expect(201);

		expect(saida.texto).toContain("tentativa de login");
		expect(saida.texto).toContain("login-1");
		expect(saida.texto).not.toContain("maria@exemplo.com");
		expect(saida.texto).not.toContain("senha-super-secreta");
		expect(saida.texto).not.toContain("token-secreto");
	});

	it("inclui o correlacaoId em todo log da requisição", () => {
		const daRequisicao = saida.linhas
			.map((linha) => JSON.parse(linha))
			.filter((registro) => registro.msg === "tentativa de login" || registro.msg === "request completed");
		expect(daRequisicao.length).toBeGreaterThanOrEqual(2);
		daRequisicao.forEach((registro) => expect(registro.correlacaoId).toBe("login-1"));
	});
});
