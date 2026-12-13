# language: pt
Funcionalidade: Esqueleto do serviço
  Como operador da plataforma
  Quero consultar a saúde do serviço
  Para saber se ele está pronto para receber tráfego

  Cenário: Consultar a saúde
    Dado o serviço no ar
    Quando consulto a saúde
    Então recebo ok
