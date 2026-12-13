import { Controller, Get, INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { configurarApp } from "../../app.setup";
import { executarComCorrelacao, obterCorrelacaoId } from "./correlacao";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

@Controller("eco")
class ControllerEco {
	@Get()
	async eco(): Promise<{ correlacaoId: string }> {
		await new Promise((resolver) => setTimeout(resolver, 5));
		return { correlacaoId: obterCorrelacaoId() };
	}
}

describe("correlação de requisições", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const modulo = await Test.createTestingModule({ controllers: [ControllerEco] }).compile();
		app = configurarApp(modulo.createNestApplication({ logger: false }));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it("propaga o x-correlation-id recebido para a resposta e para o handler", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/eco").set("x-correlation-id", "abc-123");
		expect(resposta.headers["x-correlation-id"]).toBe("abc-123");
		expect(resposta.body.correlacaoId).toBe("abc-123");
	});

	it("gera um UUID novo quando o cabeçalho tem mais de 128 caracteres", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/eco").set("x-correlation-id", "a".repeat(200));
		expect(resposta.headers["x-correlation-id"]).toMatch(UUID);
		expect(resposta.body.correlacaoId).toBe(resposta.headers["x-correlation-id"]);
	});

	it("gera um UUID novo quando o cabeçalho tem caractere fora do padrão", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/eco").set("x-correlation-id", "abc;rm -rf");
		expect(resposta.headers["x-correlation-id"]).toMatch(UUID);
	});

	it("gera um UUID novo quando não há cabeçalho", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/eco");
		expect(resposta.headers["x-correlation-id"]).toMatch(UUID);
		expect(resposta.body.correlacaoId).toBe(resposta.headers["x-correlation-id"]);
	});

	it("usa o correlacaoId da requisição no corpo de erro", async () => {
		const resposta = await request(app.getHttpServer()).get("/api/nao-existe").set("x-correlation-id", "erro-1");
		expect(resposta.body.correlacaoId).toBe("erro-1");
	});
});

describe("executarComCorrelacao", () => {
	it("disponibiliza o id dentro da função, inclusive depois de await", async () => {
		const id = await executarComCorrelacao("fila-42", async () => {
			await new Promise((resolver) => setTimeout(resolver, 1));
			return obterCorrelacaoId();
		});
		expect(id).toBe("fila-42");
	});

	it("devolve string vazia fora de qualquer contexto", () => {
		expect(obterCorrelacaoId()).toBe("");
	});
});
