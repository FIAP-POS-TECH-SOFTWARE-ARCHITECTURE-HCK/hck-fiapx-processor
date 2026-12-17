import { FalhaPermanente, FalhaTransitoria } from "./erros-processamento";
import { type ExecutarComando, executarComando } from "./executar-comando";

export type InfoVideo = { temVideo: boolean; duracaoSegundos: number };

type SaidaFfprobe = { streams?: { codec_type?: string }[]; format?: { duration?: string } };

/** Lê com ffprobe se o arquivo tem stream de vídeo e quanto dura, antes de gastar tempo extraindo frames. */
export class SondagemVideo {
	constructor(
		private readonly executar: ExecutarComando = executarComando,
		private readonly programa = process.env.FFPROBE_CAMINHO ?? "ffprobe",
	) {}

	async sondar(caminho: string): Promise<InfoVideo> {
		const argumentos = [
			"-v",
			"error",
			"-select_streams",
			"v:0",
			"-show_entries",
			"stream=codec_type:format=duration",
			"-of",
			"json",
			caminho,
		];
		let resultado;
		try {
			resultado = await this.executar(this.programa, argumentos);
		} catch (erro) {
			throw new FalhaTransitoria("ffprobe indisponível", { cause: erro });
		}
		// ffprobe sai com erro quando não reconhece o conteúdo: não é vídeo.
		if (resultado.codigo !== 0) return { temVideo: false, duracaoSegundos: 0 };
		let saida: SaidaFfprobe;
		try {
			saida = JSON.parse(resultado.stdout) as SaidaFfprobe;
		} catch {
			return { temVideo: false, duracaoSegundos: 0 };
		}
		const temVideo = (saida.streams ?? []).some((stream) => stream.codec_type === "video");
		const duracao = Number(saida.format?.duration);
		return { temVideo, duracaoSegundos: Number.isFinite(duracao) ? duracao : 0 };
	}

	/** Lança `FalhaPermanente` se não for vídeo ou passar da duração máxima. */
	async validar(caminho: string, duracaoMaximaSegundos: number): Promise<InfoVideo> {
		const info = await this.sondar(caminho);
		if (!info.temVideo) {
			throw new FalhaPermanente("FORMATO_INVALIDO", "O arquivo enviado não é um vídeo reconhecido.");
		}
		if (info.duracaoSegundos > duracaoMaximaSegundos) {
			throw new FalhaPermanente(
				"VIDEO_MUITO_LONGO",
				`O vídeo tem ${Math.ceil(info.duracaoSegundos)} s; o máximo aceito é ${duracaoMaximaSegundos} s.`,
			);
		}
		return info;
	}
}
