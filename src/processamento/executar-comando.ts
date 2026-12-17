import { spawn } from "node:child_process";

export type ResultadoComando = { codigo: number | null; stdout: string; stderr: string };

/** Executa um programa com argumentos em array (nunca por shell) e devolve código de saída e saídas. */
export type ExecutarComando = (programa: string, argumentos: string[]) => Promise<ResultadoComando>;

const LIMITE_SAIDA = 64 * 1024;

const anexar = (atual: string, pedaco: Buffer): string => (atual.length >= LIMITE_SAIDA ? atual : atual + pedaco.toString("utf8"));

export const executarComando: ExecutarComando = (programa, argumentos) =>
	new Promise((resolve, reject) => {
		const filho = spawn(programa, argumentos, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
		let stdout = "";
		let stderr = "";
		filho.stdout.on("data", (pedaco: Buffer) => (stdout = anexar(stdout, pedaco)));
		filho.stderr.on("data", (pedaco: Buffer) => (stderr = anexar(stderr, pedaco)));
		filho.on("error", reject);
		filho.on("close", (codigo) => resolve({ codigo, stdout, stderr }));
	});
