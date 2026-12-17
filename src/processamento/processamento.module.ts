import { S3Client } from "@aws-sdk/client-s3";
import { SNSClient } from "@aws-sdk/client-sns";
import { SQSClient } from "@aws-sdk/client-sqs";
import { Module } from "@nestjs/common";
import { tmpdir } from "node:os";
import { criarClienteAws } from "../common/aws/criar-cliente-aws";
import { SnsPublicador } from "../mensageria/sns-publicador";
import { ArmazenamentoS3 } from "./armazenamento.s3";
import { ConsumidorProcessamento, OPCOES_PADRAO } from "./consumidor-processamento";
import { EmpacotadorZip } from "./empacotador-zip";
import { ExtratorFrames } from "./extrator-frames";
import { HeartbeatVisibilidade } from "./heartbeat-visibilidade";
import { ProcessadorService } from "./processador.service";
import { ProcessarVideoUseCase } from "./processar-video.use-case";
import { SondagemVideo } from "./sondagem-video";

const numero = (valor: string | undefined, padrao: number): number => {
	const convertido = Number(valor);
	return valor && Number.isFinite(convertido) ? convertido : padrao;
};

/** Monta o consumidor com tudo vindo do ambiente. Falta de fila ou tópico derruba a subida (falha cedo). */
export function criarConsumidor(env: NodeJS.ProcessEnv = process.env): ConsumidorProcessamento {
	const filaUrl = env.SQS_PROCESSAMENTO_URL;
	if (!filaUrl) throw new Error("SQS_PROCESSAMENTO_URL não definido");
	const s3 = criarClienteAws(S3Client);
	const sqs = criarClienteAws(SQSClient);
	const casoDeUso = new ProcessarVideoUseCase({
		armazenamento: new ArmazenamentoS3(s3),
		empacotador: new EmpacotadorZip(s3),
		sondagem: new SondagemVideo(),
		extrator: new ExtratorFrames(),
		publicador: new SnsPublicador(criarClienteAws(SNSClient), env.SNS_TOPICO_EVENTOS_ARN),
		config: {
			diretorioTrabalho: env.DIRETORIO_TRABALHO ?? tmpdir(),
			duracaoMaximaSegundos: numero(env.DURACAO_MAXIMA_SEGUNDOS, 1800),
		},
	});
	return new ConsumidorProcessamento(sqs, filaUrl, casoDeUso, new HeartbeatVisibilidade(sqs), {
		...OPCOES_PADRAO,
		visibilidadeRetentativaSegundos: numero(env.VISIBILIDADE_RETENTATIVA_SEGUNDOS, OPCOES_PADRAO.visibilidadeRetentativaSegundos),
		heartbeat: {
			intervaloMs: numero(env.HEARTBEAT_INTERVALO_MS, OPCOES_PADRAO.heartbeat.intervaloMs),
			extensaoSegundos: numero(env.HEARTBEAT_EXTENSAO_SEGUNDOS, OPCOES_PADRAO.heartbeat.extensaoSegundos),
		},
	});
}

@Module({
	providers: [
		{ provide: ConsumidorProcessamento, useFactory: () => criarConsumidor() },
		{
			provide: ProcessadorService,
			useFactory: (consumidor: ConsumidorProcessamento) => new ProcessadorService(consumidor),
			inject: [ConsumidorProcessamento],
		},
	],
})
export class ProcessamentoModule {}
