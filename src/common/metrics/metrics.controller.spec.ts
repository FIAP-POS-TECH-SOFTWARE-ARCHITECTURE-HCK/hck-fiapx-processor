import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { configurarApp } from "../../app.setup";
import { HealthModule } from "../../modules/health/health.module";
import { MetricsModule } from "./metrics.module";

describe("GET /metrics", () => {
	let app: INestApplication;

	beforeAll(async () => {
		const modulo = await Test.createTestingModule({ imports: [HealthModule, MetricsModule] }).compile();
		app = configurarApp(modulo.createNestApplication({ logger: false }));
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it("expõe o histograma HTTP com método, rota e status, no formato Prometheus", async () => {
		await request(app.getHttpServer()).get("/health").expect(200);
		const resposta = await request(app.getHttpServer()).get("/metrics");
		expect(resposta.status).toBe(200);
		expect(resposta.headers["content-type"]).toContain("text/plain");
		expect(resposta.text).toContain("fiapx_http_request_duration_seconds_bucket");
		expect(resposta.text).toMatch(/fiapx_http_request_duration_seconds_count\{metodo="GET",rota="\/health",status="200"\} \d+/);
	});

	it("expõe as métricas default do processo com prefixo fiapx_", async () => {
		const resposta = await request(app.getHttpServer()).get("/metrics");
		expect(resposta.text).toContain("fiapx_process_cpu_user_seconds_total");
	});

	it("agrupa rota inexistente num rótulo fixo para não explodir a cardinalidade", async () => {
		await request(app.getHttpServer()).get("/api/qualquer/coisa/123");
		const resposta = await request(app.getHttpServer()).get("/metrics");
		expect(resposta.text).toContain('rota="nao_mapeada"');
		expect(resposta.text).not.toContain("/api/qualquer/coisa/123");
	});
});
