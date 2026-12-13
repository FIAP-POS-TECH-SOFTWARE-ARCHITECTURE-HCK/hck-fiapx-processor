import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { configurarApp } from "../../app.setup";
import { HealthModule } from "./health.module";

describe("GET /health", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const modulo = await Test.createTestingModule({ imports: [HealthModule] }).compile();
		app = configurarApp(modulo.createNestApplication({ logger: false }));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it("responde 200 { status: ok } fora do prefixo /api", async () => {
		const resposta = await request(app.getHttpServer()).get("/health");
		expect(resposta.status).toBe(200);
		expect(resposta.body).toEqual({ status: "ok" });
	});

	it("aplica os cabeçalhos de segurança do helmet", async () => {
		const resposta = await request(app.getHttpServer()).get("/health");
		expect(resposta.headers["x-content-type-options"]).toBe("nosniff");
	});
});
