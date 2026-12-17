# language: pt
Funcionalidade: Processamento do vídeo enviado
  O worker transforma o vídeo em um zip com 1 frame por segundo e avisa o resultado.

  Cenário: Vídeo válido vira zip com 1 frame por segundo
    Dado um vídeo de 4 segundos enviado pelo usuário
    Quando o worker processa o upload
    Então o zip tem os frames "frame_0001.png, frame_0002.png, frame_0003.png, frame_0004.png"
    E o evento "VideoProcessado" é publicado com 4 frames
    E o vídeo original é apagado

  Cenário: Arquivo que não é vídeo falha com aviso
    Dado um documento renomeado para ".mp4" enviado pelo usuário
    Quando o worker processa o upload
    Então nenhum zip é gerado
    E o evento "VideoFalhou" é publicado com o código "FORMATO_INVALIDO"
    E o vídeo original é apagado

  Cenário: Reentrega depois de pronto não reprocessa
    Dado um vídeo de 2 segundos enviado pelo usuário
    E o worker já processou o upload
    Quando a mesma mensagem é entregue de novo
    Então o ffmpeg não roda de novo
    E o evento "VideoProcessado" é publicado de novo com o mesmo id
