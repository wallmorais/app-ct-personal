# Transição para a gravação com controle de versão (010)

## Ordem: o app primeiro

| Fase | O que se faz | App antigo | App novo |
|---|---|---|---|
| 0 | hoje | grava sem conferência | — |
| 1 | publicar o app novo, **sem** a 010 | grava sem conferência | grava sem conferência, como o antigo |
| 2 | esperar os aparelhos atualizarem e aplicar `migrations/010_data_version.sql` | grava até a conta ter a 1ª gravação com versão; depois recebe PT426 | ao reabrir, grava conferindo a versão |
| 3 | aplicar `manual/011_encerrar_app_antigo.sql` | sempre recusado | grava conferindo a versão |

Publicar primeiro dá aos aparelhos a chance de atualizar antes que exista
qualquer recusa. Entre as fases 1 e 2 **não há proteção nova** contra aparelho
desatualizado.

Um app novo que ficou aberto desde antes da 010 continua gravando sem versão até
ser reaberto. Se a conta já tiver gravado com versão em outro aparelho, ele
recebe PT426, guarda as duas versões e pergunta qual manter.

## Conflitos: nada é descartado sem cópia

Antes de perguntar "qual versão manter", o app guarda as duas em
Configurações → Cópias de conflito (no aparelho que perguntou).

- Os backups automáticos e os de importação não apagam essas cópias.
- Só o conflito mais recente de cada conta é mantido (para não encher o
  armazenamento). Um novo conflito substitui a cópia anterior: baixe-a antes.
- Se não houver espaço, a escolha só é liberada depois de baixar as duas cópias.
- A cópia não é mesclada sozinha. Importá-la **substitui todos os dados**; para
  preservar o que é mais recente, refaça só a alteração que faltou.

## App antigo recusado (PT426): pode haver perda

O app antigo mostra "Erro ao salvar" e a alteração fica só no cache do aparelho.
O que acontece depois depende de qual versão abre em seguida:

- **Já abre atualizada:** o cache é guardado uma vez em Backups como
  `antes_da_atualizacao_…` (entra no limite de 3 backups).
- **Ainda abre a antiga:** ela sobrescreve o cache com os dados do servidor e a
  alteração recusada **se perde**. O app já publicado não pode ser corrigido.

Como o PWA costuma servir a versão guardada na primeira reabertura depois de um
deploy, o segundo caso é possível para quem não reabriu o app entre as fases 1
e 2. Vale pedir aos professores que fechem e abram o app duas vezes antes da 010.

## Outros limites

- Até a primeira gravação com versão numa conta, um app antigo desatualizado
  ainda pode sobrescrever dados.
- Abrir um app antigo regrava os dados e muda a versão; um app novo pode então
  mostrar um conflito sem que ninguém tenha editado no antigo.
- Não há como comprovar que não restam apps antigos: recusas não são registradas
  e aparelhos parados são invisíveis. A data da fase 3 é uma decisão, avisada
  aos usuários, e não o resultado de uma medição.

## Rollback

1. **Só o deploy do app foi revertido:** as contas que já gravaram com versão
   continuam recusando o antigo. Liberar com
   `update public.data_versions set requires_check = false;`
2. **Remover tudo:** `manual/010_rollback.sql`. O app novo que estiver aberto
   **não** troca de função ao falhar uma gravação: mostra "Erro ao salvar" até
   ser reaberto. (Sem gravação pendente, ele percebe a remoção ao voltar para o
   primeiro plano.) Ao reabrir, se o cache diferir do servidor, ele pergunta
   qual manter.

Depois de um rollback, reaplicar a 010 recomeça as versões do zero, e os números
podem se repetir.
