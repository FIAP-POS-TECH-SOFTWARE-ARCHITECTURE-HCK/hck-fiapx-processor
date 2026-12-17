export type CodigoFalha = "FORMATO_INVALIDO" | "SEM_FRAMES" | "ERRO_FFMPEG" | "VIDEO_MUITO_LONGO";

const TAMANHO_MAXIMO_MOTIVO = 500;

/** Erro do próprio vídeo: tentar de novo não muda nada. Vira `VideoFalhou` e a mensagem é apagada. */
export class FalhaPermanente extends Error {
	readonly motivo: string;

	constructor(
		public readonly codigo: CodigoFalha,
		motivo: string,
	) {
		const limpo = motivo.trim().slice(0, TAMANHO_MAXIMO_MOTIVO) || codigo;
		super(limpo);
		this.name = "FalhaPermanente";
		this.motivo = limpo;
	}
}

/** Erro de infraestrutura (S3, SNS, disco): a mensagem volta para a fila e é tentada de novo. */
export class FalhaTransitoria extends Error {
	constructor(mensagem: string, options?: { cause?: unknown }) {
		super(mensagem, options);
		this.name = "FalhaTransitoria";
	}
}

/**
 * Primeira linha não vazia da saída de erro, sem caminhos de arquivo: o texto vai para o usuário,
 * então não pode expor a estrutura de pastas do worker.
 */
export function resumirSaidaErro(stderr: string, caminhosOcultos: string[]): string {
	const linha = stderr.split(/\r?\n/).find((texto) => texto.trim() !== "") ?? "";
	let resumo = linha;
	for (const caminho of caminhosOcultos.filter(Boolean).sort((a, b) => b.length - a.length)) {
		resumo = resumo.split(caminho).join("<arquivo>");
	}
	// Qualquer caminho absoluto que sobrou (Unix ou Windows).
	resumo = resumo.replace(/(?:[A-Za-z]:)?[\\/](?:[^\s:'"\\/]+[\\/])+[^\s:'"]*/g, "<arquivo>");
	return resumo.trim();
}
