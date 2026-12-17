import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import { HeartbeatVisibilidade } from "./heartbeat-visibilidade";

describe("HeartbeatVisibilidade", () => {
	beforeEach(() => jest.useFakeTimers());
	afterEach(() => jest.useRealTimers());

	it("estende a visibilidade em 300 s a cada intervalo e para quando pedido", async () => {
		const sqs = new SQSClient({ region: "us-east-1" });
		const send = jest.spyOn(sqs, "send").mockResolvedValue({} as never);

		const batimento = new HeartbeatVisibilidade(sqs).iniciar("fila", "rh", { intervaloMs: 60_000, extensaoSegundos: 300 });
		await jest.advanceTimersByTimeAsync(59_999);
		expect(send).not.toHaveBeenCalled();
		await jest.advanceTimersByTimeAsync(1);
		await jest.advanceTimersByTimeAsync(60_000);
		batimento.parar();
		await jest.advanceTimersByTimeAsync(180_000);

		expect(send).toHaveBeenCalledTimes(2);
		const comando = send.mock.calls[0][0] as ChangeMessageVisibilityCommand;
		expect(comando.input).toEqual({ QueueUrl: "fila", ReceiptHandle: "rh", VisibilityTimeout: 300 });
	});

	it("falha ao estender só é registrada", async () => {
		const sqs = new SQSClient({ region: "us-east-1" });
		const send = jest.spyOn(sqs, "send").mockRejectedValue(new Error("rede") as never);

		const batimento = new HeartbeatVisibilidade(sqs).iniciar("fila", "rh", { intervaloMs: 10, extensaoSegundos: 300 });
		await jest.advanceTimersByTimeAsync(10);
		batimento.parar();

		expect(send).toHaveBeenCalledTimes(1);
	});
});
