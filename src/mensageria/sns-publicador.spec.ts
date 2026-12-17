import { PublishCommand, SNSClient } from "@aws-sdk/client-sns";
import { criarEnvelope } from "./envelope";
import { SnsPublicador } from "./sns-publicador";

const TOPICO = "arn:aws:sns:us-east-1:000000000000:hck-fiapx-eventos-local";
const VIDEO = "7d9e4b2c-1f3a-4e5b-8c6d-2b3c4d5e6f70";
const USUARIO = "3f6c2a1e-8b4d-4c7a-9e2f-1a2b3c4d5e6f";

function criar() {
	const sns = new SNSClient({ region: "us-east-1" });
	const send = jest.spyOn(sns, "send").mockResolvedValue({} as never);
	return { publicador: new SnsPublicador(sns, TOPICO), send };
}

describe("SnsPublicador", () => {
	it("sem tópico configurado não sobe", () => {
		expect(() => new SnsPublicador(new SNSClient({}), undefined)).toThrow("SNS_TOPICO_EVENTOS_ARN não definido");
	});

	it("publica o envelope com tipo, origem e correlação nos atributos", async () => {
		const { publicador, send } = criar();
		const evento = criarEnvelope("ProcessamentoIniciado", { videoId: VIDEO, usuarioId: USUARIO, tentativa: 1 }, "corr-1");

		await publicador.publicar(evento);

		const comando = send.mock.calls[0][0] as PublishCommand;
		expect(comando.input).toEqual({
			TopicArn: TOPICO,
			Message: JSON.stringify(evento),
			MessageAttributes: {
				tipo: { DataType: "String", StringValue: "ProcessamentoIniciado" },
				origem: { DataType: "String", StringValue: "processor" },
				correlacaoId: { DataType: "String", StringValue: "corr-1" },
			},
		});
	});

	it("recusa evento fora do contrato sem publicar", async () => {
		const { publicador, send } = criar();
		const evento = criarEnvelope("ProcessamentoIniciado", { videoId: "nao-uuid", usuarioId: USUARIO, tentativa: 0 }, "corr-1");

		await expect(publicador.publicar(evento)).rejects.toThrow("fora do contrato");
		expect(send).not.toHaveBeenCalled();
	});

	it("mantém o eventoId informado", () => {
		expect(criarEnvelope("VideoFalhou", {}, "c", "id-fixo").eventoId).toBe("id-fixo");
	});
});
