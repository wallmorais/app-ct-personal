# Backup do banco (antes da 010)

O script só lê o banco. Ele não aplica migração nem altera dados.

## Preparar (uma vez)

1. No painel do Supabase: **Database → Settings → SSL Configuration → Download
   certificate**. Deixe `prod-ca-2021.crt` na pasta Downloads.
2. Clique em **Connect** no topo, escolha **Session pooler** e copie o endereço.
   Não troque `[YOUR-PASSWORD]` pela senha.
3. Tenha a senha do **banco** (não é a da conta do Supabase nem a do app).

## Fazer o backup

Na pasta do projeto:

    npm --prefix scripts/backup-banco ci
    npm --prefix scripts/backup-banco run backup

Só vale se terminar com "Backup concluído e conferido". Confira na tabela se o
número de alunos e registros faz sentido.

## O que é salvo

Em `~/Backups/controle-personal/<data>/`:

- `dados.json`: todas as tabelas do schema `public`;
- `estrutura.json`: funções, permissões, triggers, policies e colunas;
- `restaurar.sql`: volta as 9 tabelas do app ao estado do backup;
- `resumo.json`: contagens e códigos de conferência.

Contém dados pessoais dos alunos, sem criptografia: não commitar nem enviar por
mensagem. **Não inclui** logins e senhas (`auth.users`) nem arquivos do Storage.

## Restaurar

Problema com a 010 não exige restaurar dados: use `supabase/manual/010_rollback.sql`.
`restaurar.sql` é para perda de dados. Ele **substitui os dados de todas as
contas** e descarta o que foi salvo depois do backup. As contas precisam existir.
