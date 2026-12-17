import { ConsumidorProcessamento } from "./consumidor-processamento";
import { ProcessadorService } from "./processador.service";
import { criarConsumidor } from "./processamento.module";

describe("criarConsumidor", () => {
	it("sem a fila configurada não sobe", () => {
		expect(() => criarConsumidor({})).toThrow("SQS_PROCESSAMENTO_URL não definido");
	});

	it("sem o tópico configurado não sobe", () => {
		expect(() => criarConsumidor({ SQS_PROCESSAMENTO_URL: "http://fila" })).toThrow("SNS_TOPICO_EVENTOS_ARN não definido");
	});

	it("monta com fila e tópico, aceitando ajustes numéricos do ambiente", () => {
		const consumidor = criarConsumidor({
			SQS_PROCESSAMENTO_URL: "http://fila",
			SNS_TOPICO_EVENTOS_ARN: "arn:aws:sns:us-east-1:000000000000:t",
			DURACAO_MAXIMA_SEGUNDOS: "60",
			VISIBILIDADE_RETENTATIVA_SEGUNDOS: "abc",
			HEARTBEAT_INTERVALO_MS: "1000",
		});

		expect(consumidor).toBeInstanceOf(ConsumidorProcessamento);
	});
});

describe("ProcessadorService", () => {
	it("liga o consumidor na subida e o para no desligamento com a espera configurada", async () => {
		const consumidor = { iniciar: jest.fn(), parar: jest.fn().mockResolvedValue(undefined) };
		const servico = new ProcessadorService(consumidor, 1234);

		servico.onApplicationBootstrap();
		await servico.beforeApplicationShutdown();

		expect(consumidor.iniciar).toHaveBeenCalled();
		expect(consumidor.parar).toHaveBeenCalledWith(1234);
	});

	it("espera padrão abaixo do prazo do pod", () => {
		const consumidor = { iniciar: jest.fn(), parar: jest.fn().mockResolvedValue(undefined) };
		void new ProcessadorService(consumidor).beforeApplicationShutdown();

		expect(consumidor.parar).toHaveBeenCalledWith(870_000);
	});
});
