# hck-fiapx-processor

## O que é

Worker que extrai os frames dos vídeos com ffmpeg e gera o zip. Ele faz o trabalho do projeto base fora da requisição HTTP: lê os uploads da fila, processa um vídeo por vez e publica o resultado para o video-service e o notification-service.

Responsabilidade, entradas, saídas e decisões locais em [docs/arquitetura.md](docs/arquitetura.md).

### Como funciona

Para cada mensagem da fila `hck-fiapx-processamento-<env>` (evento `s3:ObjectCreated` do prefixo `uploads/`):

1. Lê o metadata do original (`HeadObject`). Se o objeto não existe mais (vídeo excluído ou expirado), encerra sem publicar nada.
2. Se o zip já existe com a metadata `quantidade-frames`, não reprocessa: só republica `VideoProcessado`.
3. Publica `ProcessamentoIniciado`.
4. Baixa o original para `DIRETORIO_TRABALHO/<videoId>/`.
5. Valida com `ffprobe`: precisa ter stream de vídeo e no máximo `DURACAO_MAXIMA_SEGUNDOS`.
6. Extrai 1 frame por segundo em PNG (`ffmpeg -vf fps=1`), com os nomes `frame_0001.png`, `frame_0002.png`... do projeto base.
7. Monta o zip em streaming direto para `zips/<usuarioId>/<videoId>.zip` (upload multipart: um zip pela metade nunca fica visível).
8. Publica `VideoProcessado` e apaga o original.

O diretório de trabalho é apagado ao final, com sucesso ou erro.

#### Erros

| Tipo                            | Exemplos                                                             | O que acontece                                                                                            |
| ------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Do vídeo (permanente)           | `FORMATO_INVALIDO`, `SEM_FRAMES`, `ERRO_FFMPEG`, `VIDEO_MUITO_LONGO` | publica `VideoFalhou`, apaga o original e a mensagem                                                      |
| De infraestrutura (transitório) | S3, SNS ou disco indisponível                                        | a mensagem volta à fila em 30 s; na 3ª entrega vai para a DLQ, e o video-service marca o vídeo como falho |

O `motivo` de `VideoFalhou` traz a primeira linha do erro do ffmpeg, sem caminhos de arquivo.

#### Idempotência

Os ids de `VideoProcessado` e `VideoFalhou` são UUID v5 de `videoId + tipo`. Uma republicação sai com o mesmo `eventoId`, e o consumidor descarta a repetida.

#### Fila e desligamento

- Uma mensagem por vez. Enquanto o vídeo é processado, a visibilidade da mensagem é estendida em 300 s a cada 60 s.
- No `SIGTERM`, o worker para de buscar mensagens e espera o vídeo atual por até `ESPERA_DESLIGAMENTO_MS`. Se não der tempo, devolve a mensagem para a fila na hora.

### Métricas

Em `/metrics`, além das métricas padrão do Node:

| Métrica                                                 | Tipo                      | O que mede                                                                                              |
| ------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------- |
| `fiapx_processamento_duracao_segundos{resultado}`       | histograma (5 s a 1800 s) | tempo do recebimento ao resultado publicado                                                             |
| `fiapx_processamento_frames`                            | histograma                | frames extraídos por vídeo                                                                              |
| `fiapx_processamento_resultado_total{resultado,codigo}` | contador                  | vídeos por resultado (`SUCESSO`, `FALHA_PERMANENTE`, `FALHA_TRANSITORIA`, `IGNORADO`) e código de falha |
| `fiapx_processamento_em_andamento`                      | gauge                     | 1 enquanto o pod processa um vídeo                                                                      |

## Como rodar localmente

> Primeira vez no projeto? O [guia de execução](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-infra-db/blob/main/docs/guia-de-execucao.md) mostra o passo a passo do zero: clonar os repositórios, rodar
> tudo localmente e subir numa conta do AWS Academy.

**Só este serviço**, com as dependências do `docker-compose.dev.yml`:

Precisa de Node 22, Docker e ffmpeg no PATH.

```bash
npm ci
npm run dev:up        # MiniStack e demais dependências
npm run aws:local     # cria filas, tópicos e bucket
SQS_PROCESSAMENTO_URL=http://localhost:4566/000000000000/hck-fiapx-processamento-local \
SNS_TOPICO_EVENTOS_ARN=arn:aws:sns:us-east-1:000000000000:hck-fiapx-eventos-local \
AWS_ENDPOINT_URL=http://localhost:4566 AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test \
npm run start:dev
```

**O sistema inteiro** (os 4 serviços e a web) sobe com o script da web, com os repositórios clonados lado a lado:

```bash
cd ../hck-fiapx-web
npm run e2e:ambiente            # http://localhost:3000
npm run e2e:ambiente -- --parar
```

## Testes e cobertura

```bash
npm run lint:check
npm run test:cov          # unitários e BDD (usam o ffmpeg local)
npm run test:integracao   # MiniStack via Testcontainers
```

A cobertura mínima é de 80% (linhas e branches). `npm run sonar:scan` roda a análise no SonarQube e o quality gate "Cobertura 80", com o mesmo script do CI (SonarQube em `SONAR_HOST_URL`, padrão `http://localhost:9000`).

![Análise no SonarQube](docs/evidencias/sonar.png)

## CI/CD

- **CI** (`.github/workflows/ci.yml`, workflow comum da organização) em todo PR: `lint`, `testes` (com ffmpeg no runner), `integracao`, `qualidade` (SonarQube), `contrato`, `build` e `seguranca` (`npm audit` e Trivy).

Imagem `node:22-alpine` com ffmpeg. No EKS (`k8s/`):

- Cada pod processa 1 vídeo por vez, com requests de 1 CPU, 1 GiB de memória e 4 GiB de disco temporário, e limites de 2 CPU, 2 GiB e 8 GiB.
- `/trabalho` é um `emptyDir` de até 8 GiB. `terminationGracePeriodSeconds: 900` dá tempo de terminar o vídeo atual num desligamento.
- O KEDA escala pela fila `hck-fiapx-processamento-<env>` (1 pod por mensagem): homolog de 0 a 5 pods, prod de 1 a 10. A URL da fila vem do ambiente do container (`queueURLFromEnv`).
- O CD (`.github/workflows/cd.yml`) usa o workflow comum da organização: `develop` vai para homolog e `main` para prod. Fila e tópico vêm do SSM (`/fiapx/<env>/sqs-processamento-url` e `/fiapx/<env>/sns-eventos-arn`). Não há migrations.

## Configuração

| Variável                                                 | Padrão                      | Uso                                                  |
| -------------------------------------------------------- | --------------------------- | ---------------------------------------------------- |
| `SQS_PROCESSAMENTO_URL`                                  | — (obrigatória)             | fila de uploads a processar                          |
| `SNS_TOPICO_EVENTOS_ARN`                                 | — (obrigatória)             | tópico onde saem os eventos                          |
| `AWS_REGION`                                             | `us-east-1`                 |                                                      |
| `AWS_ENDPOINT_URL`                                       | —                           | só local (MiniStack)                                 |
| `DIRETORIO_TRABALHO`                                     | pasta temporária do sistema | `/trabalho` no cluster                               |
| `DURACAO_MAXIMA_SEGUNDOS`                                | `1800`                      |                                                      |
| `FFMPEG_CAMINHO` / `FFPROBE_CAMINHO`                     | `ffmpeg` / `ffprobe`        |                                                      |
| `VISIBILIDADE_RETENTATIVA_SEGUNDOS`                      | `30`                        | espera antes de tentar de novo após erro transitório |
| `HEARTBEAT_INTERVALO_MS` / `HEARTBEAT_EXTENSAO_SEGUNDOS` | `60000` / `300`             |                                                      |
| `ESPERA_DESLIGAMENTO_MS`                                 | `870000`                    |                                                      |
| `PORT`                                                   | `3003`                      | `/health` e `/metrics`                               |

## Links

- [Arquitetura deste serviço](docs/arquitetura.md)
- [Visão geral da arquitetura do FIAP X](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK/hck-fiapx-video-service/blob/main/docs/arquitetura/visao-geral.md)
- Organização: [FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK](https://github.com/FIAP-POS-TECH-SOFTWARE-ARCHITECTURE-HCK)
