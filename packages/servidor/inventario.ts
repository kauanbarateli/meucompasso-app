/**
 * Os dados pessoais das tabelas do próprio serviço: identidade, recibos, diário e fila. Os
 * prazos saem dos mesmos números que a limpeza usa.
 */

import { LIMITES, prazoCumprido } from "./lib/limites.ts";
import { LIMITES_DE_OPERACAO } from "./lib/operacoes-regras.ts";
import { GUARDA_DIAS } from "./lib/regras-diagnostico.ts";
import type { DeclaracaoDeTabela, NaturezaDaColuna } from "./modulo.ts";

const RECEBE = ["hospedagem", "banco"] as const;
const COM_A_CONTA = "Enquanto a conta existir.";
/** O que o texto promete: o prazo mais longo que a limpeza deixa um registro durar. */
export const PRAZOS_CUMPRIDOS = {
  diagnostico: prazoCumprido(GUARDA_DIAS),
  recibos: prazoCumprido(LIMITES.recibosDias),
  diario: prazoCumprido(LIMITES.diarioDias),
  concluidos: prazoCumprido(LIMITES.concluidosDias),
  comFalha: prazoCumprido(LIMITES.comFalhaDias),
  /** Do que sai assim que vence, como código, token e acesso sem conta. */
  vencidos: prazoCumprido(0),
  /** Proposta de ação em outro serviço em que ninguém mexeu, com o texto dela. */
  propostas: prazoCumprido(LIMITES_DE_OPERACAO.propostaDias),
  /** O histórico das ações terminadas, sem o texto. */
  historico: prazoCumprido(LIMITES_DE_OPERACAO.historicoDias),
};
/** Os três registros do envio acompanham o mesmo arquivo (ADRs 0061 e 0148). */
const RETENCAO_DE_ARQUIVOS =
  "No Drive, até a exclusão da conta, o esvaziamento da lixeira ou a limpeza dos itens que completaram trinta dias nela. Fora do Drive, a foto de perfil, a foto do Painel, a capa de projeto e a foto de capa de livro ficam até você as trocar ou remover, ou até a exclusão da conta; a capa de um projeto excluído sai depois dos 30 dias em que dá para desfazer, e a foto de capa de um livro excluído, na limpeza diária depois de 30 dias. Uma imagem que chegou inteira e não foi aplicada sai, se for capa de projeto ou de livro, na limpeza diária depois de 24 horas; se for foto de perfil ou do Painel, na próxima troca daquela foto ou na exclusão da conta. O envio que não termina pode ter seus bytes removidos após 24 horas, respeitado o prazo do envio.";
/** Para o que existe antes da conta: o acesso. */
const COM_O_ACESSO = () =>
  `${COM_A_CONTA} Um cadastro que não chega a virar conta é apagado em até ${PRAZOS_CUMPRIDOS.vencidos} dias.`;
const APOS_VENCER = `Apagado na limpeza diária, até ${PRAZOS_CUMPRIDOS.vencidos} dias depois de vencer.`;

const colunas = (grupos: Partial<Record<NaturezaDaColuna, string>>) =>
  Object.fromEntries(
    Object.entries(grupos).flatMap(([natureza, nomes]) =>
      nomes.split(" ").map((nome) => [nome, natureza as NaturezaDaColuna]),
    ),
  );

export const inventarioDoServico: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "activity_private.test_accounts",
    colunas: { owner_id: "identificacao" },
    guarda: "A marca de conta sintética usada em testes da operação.",
    para: "Excluir contas de teste da contagem de pessoas ativas.",
    prazo: "Até a exclusão da conta.",
    recebe: RECEBE,
  },
  {
    tabela: "activity_private.action_series",
    colunas: colunas({ tecnico: "series commands closes_on finalized" }),
    semDadoPessoal: "Versões da lista geral de ações, sem dados das contas.",
  },
  {
    tabela: "activity_private.active_people_daily",
    colunas: colunas({
      tecnico:
        "series day active_people first_actions days_to_first returned_day_1 returned_day_7 deleted_active",
    }),
    semDadoPessoal: "Totais diários sem identificador de conta ou conteúdo de ações.",
  },
  {
    tabela: "public.draft_keys",
    colunas: {
      owner_id: "identificacao",
      browser_hash: "tecnico",
      version: "tecnico",
      key_bytes: "tecnico",
      trusted: "tecnico",
      expires_at: "tecnico",
    },
    guarda:
      "Um resumo do número aleatório do navegador, a escolha e a chave para os rascunhos autorizados; o texto fica no navegador.",
    para: "Permitir que você retome o rascunho no navegador autorizado.",
    prazo: `A escolha e a chave vencem após trinta dias sem uso; a linha sai com a conta ou na limpeza em até ${PRAZOS_CUMPRIDOS.vencidos} dias após vencer.`,
    recebe: RECEBE,
  },
  {
    tabela: "operation_diagnostics.events",
    colunas: colunas({ tecnico: "request_id event code observed_at server_error record" }),
    guarda:
      "O tipo, a duração, o código e a contagem de falhas, com uma referência trocada da conta quando disponível.",
    para: "Descobrir onde o serviço falhou, quanto demorou e quantas contas foram afetadas.",
    prazo: `Até ${PRAZOS_CUMPRIDOS.diagnostico} dias, incluindo a limpeza diária. Excluir a conta apaga a ligação ativa entre ela e a referência. O histórico que a Neon guarda do banco pode conservar essa ligação por mais um tempo.`,
    recebe: RECEBE,
  },
  {
    tabela: "operation_diagnostics.account_usage",
    colunas: colunas({ tecnico: "day account_ref event count" }),
    guarda:
      "As contagens diárias de consultas e comandos, associadas a uma referência trocada da conta, sem conteúdo ou código de pedido.",
    para: "Estimar o consumo de recursos e planejar as cotas do serviço.",
    prazo: `Até ${PRAZOS_CUMPRIDOS.diagnostico} dias, incluindo a limpeza diária. Excluir a conta apaga a ligação ativa entre ela e a referência. O histórico que a Neon guarda do banco pode conservar essa ligação por mais um tempo.`,
    recebe: RECEBE,
  },
  {
    tabela: "operation_diagnostics.usage_totals",
    colunas: colunas({ tecnico: "day event name module channel code count duration_ms" }),
    semDadoPessoal: `Totais de uso por operação e dia, sem referência à conta, para acompanhar quantidade e duração. Guarda de ${GUARDA_DIAS} dias; a limpeza diária em lotes remove os dados após a folga e pode atrasar se houver acúmulo.`,
  },
  {
    tabela: "operation_diagnostics.episodes",
    colunas: colunas({ tecnico: "code active" }),
    semDadoPessoal: "Quais alertas de operação estão em curso, sem referência à conta.",
  },
  {
    tabela: "operation_diagnostics.alerts",
    colunas: colunas({ tecnico: "id code count observed_at" }),
    semDadoPessoal: "Ocorrências de alertas agrupados por código, contagem e horário.",
  },
  {
    tabela: "identity.user",
    colunas: colunas({
      identificacao: "id name email image",
      tecnico: "emailVerified createdAt updatedAt",
    }),
    guarda: "O seu nome e o seu e-mail.",
    para: "Criar o seu acesso e mostrar de quem é a conta.",
    prazo: COM_O_ACESSO(),
    recebe: RECEBE,
  },
  {
    tabela: "identity.account",
    colunas: colunas({
      identificacao: "id accountId userId password",
      tecnico:
        "providerId accessToken refreshToken idToken accessTokenExpiresAt refreshTokenExpiresAt scope createdAt updatedAt",
    }),
    guarda: "A sua senha, guardada só como um código do qual não se volta à senha.",
    para: "Conferir a senha quando você entra.",
    prazo: COM_O_ACESSO(),
    recebe: RECEBE,
  },
  {
    tabela: "identity.session",
    colunas: colunas({
      identificacao: "userId token ipAddress userAgent",
      tecnico: "id expiresAt createdAt updatedAt entrada_do_aplicativo",
    }),
    guarda:
      "Que você entrou: um código de sessão e a validade dele. Não guardamos o endereço de rede nem o navegador.",
    para: "Manter você conectado sem pedir a senha a cada vez.",
    prazo: `A sessão vale por 30 dias sem uso. O registro vencido sai na limpeza diária em até ${PRAZOS_CUMPRIDOS.vencidos} dias depois de vencer.`,
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_delivery_rate",
    colunas: colunas({ identificacao: "address_hash", tecnico: "id kind created_at" }),
    guarda: "Resumo do endereço e horário dos pedidos de mensagem.",
    para: "Limitar envios repetidos ao mesmo endereço.",
    prazo: "Até a limpeza dos registros vencidos.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.pending_email_change",
    colunas: colunas({ identificacao: "owner_id address", tecnico: "requested_at" }),
    guarda: "O endereço solicitado e o horário do pedido.",
    para: "Confirmar a posse antes de trocar o endereço da conta.",
    prazo: COM_O_ACESSO(),
    recebe: RECEBE,
  },
  {
    tabela: "identity.unconfirmed_recovery",
    colunas: colunas({ identificacao: "owner_id token_hash address_hash", tecnico: "expires_at" }),
    guarda: "Resumo do link e do endereço e prazo de recuperação.",
    para: "Conferir a prova do endereço ainda não confirmado.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.separated_access",
    colunas: colunas({ identificacao: "user_id", tecnico: "separated_at expires_at expired_at" }),
    guarda: "A separação do endereço e o prazo para informar outro.",
    para: "Conservar o acesso anterior e marcar o prazo vencido.",
    prazo: COM_O_ACESSO(),
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_confirmation",
    colunas: colunas({
      identificacao: "owner_id token_hash code_hash address_hash",
      tecnico: "id attempts created_at expires_at consumed_at",
    }),
    guarda: "Resumos de confirmação de endereço, tentativas e prazo.",
    para: "Confirmar o endereço na sessão da própria conta.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.daily_network_key",
    colunas: colunas({ tecnico: "key_day secret" }),
    semDadoPessoal:
      "Chave aleatória diária do serviço. Fica fora da cópia; o registro interno do banco pode retê-la pelo prazo do WAL.",
  },
  {
    tabela: "identity.registration_daily_slot",
    colunas: colunas({ identificacao: "account_hash", tecnico: "id reserved_at completed_at" }),
    guarda: "Reserva do teto diário e resumo da conta criada.",
    para: "Conter a criação de contas em concorrência sem guardar o endereço.",
    prazo: "Janela de 24 horas, mais até 24 horas para limpeza.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.password_attempt",
    colunas: colunas({
      identificacao: "account_hash group_hash network_hash credential_hash",
      tecnico: "id created_at outcome",
    }),
    guarda: "Resumos temporários da conta, da rede ou da credencial e resultados das tentativas.",
    para: "Conter tentativas de senha e de código sem guardar o endereço de rede.",
    prazo: "Até 24 horas depois do fim da janela de contagem.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.password_denial",
    colunas: colunas({
      identificacao: "subject_hash",
      tecnico: "attempts blocked_until expires_at",
    }),
    guarda: "Um resumo temporário e a quantidade de pedidos recusados.",
    para: "Registrar os limites de senha e de código sem guardar endereços em claro.",
    prazo: "Até 24 horas depois do fim da janela de contagem.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.used_challenge",
    colunas: colunas({ tecnico: "proof_hash expires_at" }),
    semDadoPessoal: "Resumos temporários de provas de desafio já usadas, sem conta ou rede.",
  },
  {
    tabela: "identity.registration_rate_limit",
    colunas: colunas({
      identificacao: "subject_hash",
      tecnico: "scope window_end attempts",
    }),
    guarda: "Um resumo temporário da rede e contagens de cadastro e entrada sem origem conhecida.",
    para: "Conter cadastros automáticos e proteger a disponibilidade do serviço.",
    prazo: "Até 24 horas depois do fim da janela de contagem.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.recovery_network_rate_limit",
    colunas: colunas({ identificacao: "subject_hash", tecnico: "scope window_end attempts" }),
    guarda: "Um resumo temporário da rede e a contagem de pedidos de recuperação.",
    para: "Pedir desafio diante de abuso sem identificar o endereço de recuperação.",
    prazo: "Até 24 horas depois do fim da janela de contagem.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.recovery_rate_limit",
    colunas: colunas({
      identificacao: "subject_hash",
      tecnico: "accepted_at attempts allowed expires_at",
    }),
    guarda: "Um código do endereço de recuperação e contagens temporárias de pedidos.",
    para: "Limitar pedidos de recuperação e proteger o envio de mensagens.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.password_recovery",
    colunas: colunas({
      identificacao: "owner_id token_hash address_hash",
      tecnico: "expires_at queued email_queue_id",
    }),
    guarda: "O resumo do link de recuperação, a conta e o prazo.",
    para: "Conferir o link uma vez antes de definir uma nova senha.",
    prazo:
      "O token ativo vence em uma hora; o pedido pendente fica até envio, substituição, recusa ou exclusão da conta, e a limpeza remove o restante após vencer.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_outbox",
    colunas: colunas({
      identificacao: "owner_id address_hash sealed",
      tecnico: "id kind attempts next_attempt_at lease_until lease_number expires_at queued_order",
    }),
    guarda:
      "A mensagem que ainda vai sair: o seu endereço e o link, cifrados, a conta e um resumo do endereço.",
    para: "Quando o serviço envia e-mail: enviar confirmação, recuperação, aviso de segurança e aviso solicitado, e tentar de novo se o envio cair.",
    prazo: `Apagada ao sair, ao ser substituída ou recusada; a recuperação pendente permanece até um desses eventos ou a exclusão da conta. As demais mensagens que vencem são apagadas em até ${PRAZOS_CUMPRIDOS.vencidos} dias.`,
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_sent",
    colunas: colunas({ identificacao: "address_hash link_hash", tecnico: "id kind sent_at" }),
    guarda: "Um resumo do endereço, o tipo e a hora de cada mensagem enviada.",
    para: "Limitar quantas mensagens um endereço recebe por hora e por dia.",
    prazo: `Apagado na limpeza diária, em até ${PRAZOS_CUMPRIDOS.vencidos} dias.`,
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_suppression",
    colunas: colunas({
      identificacao: "address_hash",
      tecnico: "reason expires_at notice_only general_until",
    }),
    guarda:
      "Um resumo do endereço que devolveu uma mensagem ou reclamou dela, e se a reclamação é só dos avisos.",
    para: "Parar de enviar para esse endereço ou só desligar os avisos.",
    prazo: "Seis meses, e a limpeza diária apaga depois de vencer.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.email_count",
    colunas: colunas({ tecnico: "day outcome total" }),
    semDadoPessoal: "Quantas mensagens saíram, voltaram ou foram desistidas em cada dia.",
  },
  {
    tabela: "operation_switches.changes",
    colunas: colunas({
      identificacao: "changed_by database_user",
      tecnico: "id kind target enabled reason note expected_return_at changed_at",
    }),
    semDadoPessoal:
      "Quando quem opera desligou ou ligou uma parte do serviço, e por quê. Não guarda dado de quem usa o produto.",
  },
  {
    tabela: "operation_switches.overdue_alerts",
    colunas: colunas({ tecnico: "change_id alerted_at" }),
    semDadoPessoal: "Marca de que a previsão de volta vencida já foi avisada a quem opera.",
  },
  {
    tabela: "identity.verification",
    colunas: colunas({
      identificacao: "identifier value",
      tecnico: "id expiresAt createdAt updatedAt",
    }),
    guarda: "Códigos temporários usados quando outro aplicativo pede para entrar na sua conta.",
    para: "Confirmar o pedido uma única vez.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.jwks",
    colunas: colunas({ tecnico: "id publicKey privateKey createdAt expiresAt alg crv" }),
    semDadoPessoal: "Chaves do próprio serviço.",
  },
  {
    tabela: "identity.oauthClient",
    colunas: colunas({
      identificacao: "userId contacts",
      tecnico:
        "id clientId clientSecret clientDiscoveryId disabled skipConsent enableEndSession subjectType scopes clientCredentialsScopes createdAt updatedAt name uri icon tos policy softwareId softwareVersion softwareStatement redirectUris postLogoutRedirectUris backchannelLogoutUri backchannelLogoutSessionRequired tokenEndpointAuthMethod applicationType jwks jwksUri grantTypes responseTypes requirePKCE dpopBoundAccessTokens referenceId metadata",
    }),
    semDadoPessoal:
      "Cadastro dos aplicativos que podem se conectar, feito por quem opera. Nenhuma rota permite que uma pessoa cadastre um.",
  },
  {
    tabela: "identity.oauthResource",
    colunas: colunas({
      tecnico:
        "id identifier name accessTokenTtl refreshTokenTtl signingAlgorithm signingKeyId allowedScopes customClaims dpopBoundAccessTokensRequired disabled createdAt updatedAt policyVersion metadata",
    }),
    semDadoPessoal: "Configuração dos endereços que aceitam um aplicativo conectado.",
  },
  {
    tabela: "identity.oauthClientResource",
    colunas: colunas({ tecnico: "id clientId resourceId metadata createdAt" }),
    semDadoPessoal: "Liga um aplicativo a um endereço que ele pode usar.",
  },
  {
    tabela: "identity.oauthClientAssertion",
    colunas: colunas({ tecnico: "id expiresAt" }),
    semDadoPessoal: "Marca que uma prova de um aplicativo já foi usada.",
  },
  {
    tabela: "identity.oauthAccessToken",
    colunas: colunas({
      identificacao: "userId token sessionId",
      tecnico:
        "id clientId referenceId authorizationCodeId resources requestedUserInfoClaims refreshId expiresAt createdAt revoked confirmation scopes",
    }),
    guarda: "O acesso temporário de um aplicativo que você autorizou.",
    para: "Deixar o aplicativo autorizado usar a sua conta.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.oauthRefreshToken",
    colunas: colunas({
      identificacao: "userId token sessionId",
      tecnico:
        "id clientId referenceId authorizationCodeId resources requestedUserInfoClaims expiresAt createdAt revoked rotatedAt rotationReplayResponse rotationReplayExpiresAt authTime confirmation scopes",
    }),
    guarda: "O código que renova o acesso de um aplicativo que você autorizou.",
    para: "Não pedir a sua autorização de novo e perceber uso indevido do código.",
    prazo: APOS_VENCER,
    recebe: RECEBE,
  },
  {
    tabela: "identity.oauthConsent",
    colunas: colunas({
      identificacao: "userId",
      tecnico:
        "id clientId referenceId resources requestedUserInfoClaims scopes createdAt updatedAt",
    }),
    guarda: "Quais aplicativos você autorizou e para quê.",
    para: "Lembrar a sua escolha.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "identity.authorized_client",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "client_id channel version revoked_at generation",
    }),
    guarda: "Os aplicativos ligados à sua conta e se a ligação foi desfeita.",
    para: "Conferir, a cada pedido, se o aplicativo ainda pode entrar.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "identity.client_capability",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "client_id capability version",
    }),
    guarda: "O que cada aplicativo ligado à sua conta pede para fazer.",
    para: "Limitar o que ele faz.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "identity.approved_client_capability",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "client_id capability version",
    }),
    guarda: "O que você aceitou que cada aplicativo faça.",
    para: "Valer só o que você aceitou.",
    prazo: "Até a ligação ser desfeita ou a conta ser excluída.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.authorization_code_grant",
    colunas: colunas({
      identificacao: "owner_id device_id",
      tecnico: "code_hash client_id generation version created_at device_generation ended_at",
    }),
    guarda: "O vínculo entre uma autorização sua e o acesso que saiu dela.",
    para: "Cortar o acesso quando a autorização é desfeita.",
    prazo: `Apagado na limpeza diária, até ${PRAZOS_CUMPRIDOS.vencidos} dias depois de nenhum acesso depender dele.`,
    recebe: RECEBE,
  },
  {
    tabela: "identity.device",
    colunas: colunas({
      identificacao: "owner_id id name",
      tecnico: "client_id app_version generation created_at last_contact_at ended_at",
    }),
    guarda:
      "Cada aparelho em que você instalou o aplicativo e cada agente que você conectou: o nome, a versão instalada e a última vez que ele falou com o serviço.",
    para: "Dar acesso ao aplicativo e ao agente, e deixar você encerrar o de cada um.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "identity.agent_call_rate",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "client_id minute_start minute_calls day day_calls",
    }),
    guarda: "Quantas chamadas cada agente conectado fez no minuto e no dia correntes.",
    para: "Limitar um agente que repete chamadas sem parar.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "public.account_erasures",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico:
        "reason stage started_at revocation_started_at retry_at claim_until version trace_id",
    }),
    guarda:
      "O andamento da exclusão da sua conta: a etapa, quando começou e quando o serviço volta a ela.",
    para: "Terminar a exclusão mesmo depois de uma falha.",
    prazo: "Até a exclusão terminar; o registro sai junto com a conta.",
    recebe: RECEBE,
  },
  {
    tabela: "identity.deleted_account_tokens",
    colunas: colunas({ tecnico: "token_hash expires_at" }),
    semDadoPessoal:
      "Resumos de códigos de aplicativo que já não valem, sem referência à conta, para o aplicativo saber que ela foi excluída. Saem na limpeza diária depois de vencer.",
  },
  {
    tabela: "identity.answered_consent",
    colunas: colunas({ tecnico: "request_hash expires_at" }),
    semDadoPessoal: "Marca que um pedido de autorização já foi respondido.",
  },
  {
    tabela: "sync_meta.journal_epoch",
    colunas: colunas({ tecnico: "singleton epoch" }),
    semDadoPessoal: "Um identificador do histórico do diário, comum a todas as contas.",
  },
  {
    // A chave é a da linha que mudou: pode ser a conta ou o resumo de um endereço.
    tabela: "recovery.changes",
    colunas: colunas({
      identificacao: "key",
      tecnico: "seq schema_name table_name recorded_at",
    }),
    guarda:
      "Que um registro mudou: onde, quando e a chave dele, que pode identificar a sua conta. Nunca o conteúdo.",
    para: "Marcar o que mudou, para uma futura cópia de segurança do serviço.",
    prazo:
      "Hoje não há cópia de segurança que use essas marcas: elas ficam guardadas, sem o conteúdo, inclusive depois de a conta ser excluída.",
    recebe: RECEBE,
  },
  {
    tabela: "recovery.state",
    colunas: colunas({ tecnico: "only_row last_point" }),
    semDadoPessoal: "Até onde a cópia de segurança recebeu as mudanças.",
  },
  {
    tabela: "recovery.origin",
    colunas: colunas({ tecnico: "only_row id" }),
    semDadoPessoal: "Um identificador do banco, para juntar as partes da mesma cópia.",
  },
  {
    tabela: "recovery.copy_control",
    colunas: colunas({ tecnico: "only_row protection_enabled configured" }),
    semDadoPessoal: "Se a cópia de segurança está configurada e protegida.",
  },
  {
    tabela: "recovery.copy_episodes",
    colunas: colunas({ tecnico: "code active" }),
    semDadoPessoal: "Se há um atraso ou um incidente da cópia em andamento.",
  },
  {
    tabela: "recovery.copy_alerts",
    colunas: colunas({ tecnico: "id code count observed_at" }),
    semDadoPessoal: "Quantas vezes a cópia atrasou ou falhou, e quando.",
  },
  {
    tabela: "public.change_counters",
    colunas: colunas({ identificacao: "owner_id", tecnico: "version last_change" }),
    guarda: "A contagem de mudanças feitas na sua conta.",
    para: "Manter as telas em dia.",
    prazo: COM_A_CONTA,
    recebe: RECEBE,
  },
  {
    tabela: "public.private_access_attempts",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "scope resource_id channel failures blocked_until updated_at version",
    }),
    guarda: "Contadores técnicos de tentativas de acesso privado.",
    para: "Limitar tentativas repetidas sem guardar provas ou conteúdo.",
    prazo: "Após pelo menos dois dias sem uso, na limpeza periódica, ou na exclusão da conta.",
    recebe: RECEBE,
  },
  {
    tabela: "public.private_access_epochs",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "scope resource_id epoch updated_at version",
    }),
    guarda: "Épocas técnicas de acesso privado.",
    para: "Impedir que uma autorização antiga volte a valer.",
    prazo: "Após pelo menos dois dias sem uso, na limpeza periódica, ou na exclusão da conta.",
    recebe: RECEBE,
  },
  {
    tabela: "public.private_access_passes",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "scope resource_id generation epoch session_hash pass_hash expires_at version",
    }),
    guarda: "Resumos técnicos de passes de acesso privado, sem o passe em claro.",
    para: "Limitar o acesso à sessão e ao recurso autorizados.",
    prazo: "Até a limpeza depois do vencimento ou a exclusão da conta.",
    recebe: RECEBE,
  },
  {
    tabela: "public.operation_receipts",
    colunas: colunas({
      identificacao: "owner_id",
      // Em conflito, o recibo leva o valor atual do campo: é texto da pessoa.
      texto: "receipt",
      tecnico:
        "operation_id version digest command entity_type entity_id result entity_version change_number channel client_id recorded_at applied_on_seen activity_day activity_series",
    }),
    guarda:
      "Um comprovante de cada gravação. Quando duas mudanças se chocam, ele leva o valor que estava salvo, que pode ser um texto seu.",
    para: "Não gravar a mesma coisa duas vezes quando a rede falha.",
    prazo: `Até ${PRAZOS_CUMPRIDOS.recibos} dias. Sai na limpeza diária, mesmo que o registro já tenha sido excluído.`,
    recebe: RECEBE,
  },
  {
    tabela: "public.change_log",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "change_number version entity_type entity_id entity_version operation_id changed_at",
    }),
    guarda: "Que um registro seu mudou, e quando. Sem o conteúdo.",
    para: "Levar a mudança a outro aparelho.",
    prazo: `Até ${PRAZOS_CUMPRIDOS.diario} dias. Sai na limpeza diária.`,
    recebe: RECEBE,
  },
  {
    tabela: "public.used_identifiers",
    colunas: colunas({ identificacao: "owner_id", tecnico: "entity_type entity_id version" }),
    guarda: "O número interno de cada registro que você já criou, mesmo excluído. Sem o conteúdo.",
    para: "Impedir que um pedido atrasado atinja outro registro.",
    prazo: "Sem prazo, enquanto a conta existir.",
    recebe: RECEBE,
  },
  {
    tabela: "public.jobs",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico:
        "id version kind entity_type entity_id status created_at run_at connection_id attempts lease_until finished_at error_type error_code duration_ms seq",
    }),
    guarda: "Tarefas internas do serviço sobre os seus registros. Sem o conteúdo.",
    para: "Fazer depois o que não precisa de você esperando.",
    prazo: `Concluídas: até ${PRAZOS_CUMPRIDOS.concluidos} dias. Com falha: até ${PRAZOS_CUMPRIDOS.comFalha} dias. Pendentes: até serem feitas.`,
    recebe: RECEBE,
  },
  {
    tabela: "public.stored_objects",
    colunas: colunas({
      identificacao: "owner_id",
      texto: "original_name",
      tecnico:
        "id version purpose current_version_id current_key current_status current_sequence last_sequence created_at",
    }),
    guarda: "O nome e a finalidade de cada arquivo que você envia.",
    para: "Mostrar e entregar o arquivo certo, só a você.",
    prazo: RETENCAO_DE_ARQUIVOS,
    recebe: RECEBE,
  },
  {
    tabela: "public.stored_versions",
    colunas: colunas({
      identificacao: "owner_id",
      texto: "original_name",
      tecnico:
        "id object_id version sequence operation_id arrival_key arrival_kind final_key final_kind declared_size declared_sha256 stored_size stored_sha256 quota_reserved_size media_type status created_at expires_at finished_at checking_token checking_until",
    }),
    guarda:
      "De cada envio: o nome, o tipo, o tamanho, uma impressão do conteúdo e se ele foi aceito.",
    para: "Conferir que o arquivo guardado é o que você enviou.",
    prazo: RETENCAO_DE_ARQUIVOS,
    recebe: RECEBE,
  },
  {
    tabela: "public.stored_keys",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico:
        "object_id version_id version storage_key kind created_at cleanup_at not_before removed_at",
    }),
    guarda: "O endereço interno, sem nome nem sentido, de cada arquivo seu.",
    para: "Saber o que é seu quando for preciso entregar ou apagar.",
    prazo: RETENCAO_DE_ARQUIVOS,
    recebe: RECEBE,
  },
  {
    tabela: "storage_private.removal_queue",
    colunas: colunas({
      identificacao: "owner_id",
      tecnico: "storage_key remove_after not_before claimed_at retry_at removal_attempts",
    }),
    guarda:
      "A chave interna do arquivo, os prazos e as tentativas de remoção e, enquanto existir, o titular da conta.",
    para: "Remover os bytes no armazenamento quando a chave puder ser apagada com segurança.",
    prazo:
      "O titular sai da fila na remoção da chave ou na exclusão da conta. A chave sem titular fica até o armazenamento confirmar a remoção.",
    recebe: RECEBE,
  },
];

/**
 * A tabela das operações externas. À parte do resto do serviço porque é o módulo delas que a
 * declara, e ele só entra na montagem quando houver conector.
 */
export const inventarioDasOperacoes: readonly DeclaracaoDeTabela[] = [
  {
    tabela: "public.external_operations",
    colunas: colunas({
      identificacao: "owner_id connection_id",
      texto: "content",
      tecnico:
        "id version revision kind provider status reason channel changed_channel changed_at proposed_at confirmed_at called_at effect_until claim_until uncertain_at next_check_at checks finished_at",
    }),
    guarda:
      "As ações em outros serviços que pedem a sua confirmação: o que mudaria, onde e o que aconteceu.",
    para: "Fazer só o que você confirmou, uma vez, e mostrar o histórico.",
    prazo: `O texto: até a ação terminar. Numa proposta sem resposta, até ${PRAZOS_CUMPRIDOS.propostas} dias; num resultado em dúvida, até você resolver. O histórico, sem o texto: até ${PRAZOS_CUMPRIDOS.historico} dias depois de a ação terminar.`,
    recebe: RECEBE,
  },
];
