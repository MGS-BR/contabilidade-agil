\encoding UTF8
/* =====================================================================
   CONTABILIDADE ÁGIL — 05_atualizacao_v2.sql
   Atualiza um banco criado com a versão anterior dos scripts 01–03.

   Idempotente: pode rodar quantas vezes quiser (IF NOT EXISTS / OR
   REPLACE). Num banco novo, criado com os scripts 01–03 atuais, não
   muda nada. A API roda este script sozinha a cada inicialização
   (server/setup-db.js), então quem já tem o banco no Neon não precisa
   recriá-lo.

   Mudanças da versão 2:
     • cliente: colunas numero, complemento e bairro (preenchidas pela
       busca de CEP/CNPJ no cadastro de empresas);
     • arquivo_documento: binário dos arquivos enviados (RN02, RNF14);
     • vw_auditoria: consulta da trilha de auditoria (RF29).
   ===================================================================== */
\connect contabilidade_agil
SET search_path = contabil, public;

ALTER TABLE cliente ADD COLUMN IF NOT EXISTS numero      VARCHAR(20);
ALTER TABLE cliente ADD COLUMN IF NOT EXISTS complemento VARCHAR(80);
ALTER TABLE cliente ADD COLUMN IF NOT EXISTS bairro      VARCHAR(80);

CREATE TABLE IF NOT EXISTS arquivo_documento (
    documento_id   BIGINT      NOT NULL,
    conteudo       BYTEA       NOT NULL,
    gravado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT pk_arquivo_documento PRIMARY KEY (documento_id),
    CONSTRAINT fk_arquivo_documento FOREIGN KEY (documento_id)
        REFERENCES documento (id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT ck_arquivo_tamanho CHECK (octet_length(conteudo) BETWEEN 1 AND 10485760)
);

COMMENT ON TABLE  arquivo_documento              IS 'Binário do arquivo enviado, 1:1 com documento (RN02, RNF14).';
COMMENT ON COLUMN arquivo_documento.documento_id IS 'Documento dono do arquivo (PK e FK: relação 1:1).';
COMMENT ON COLUMN arquivo_documento.conteudo     IS 'Bytes do arquivo original (até 10 MB).';
COMMENT ON COLUMN arquivo_documento.gravado_em   IS 'Data/hora em que o arquivo foi gravado.';
COMMENT ON COLUMN cliente.logradouro             IS 'Logradouro (rua, avenida...).';
COMMENT ON COLUMN cliente.numero                 IS 'Número do endereço.';
COMMENT ON COLUMN cliente.complemento            IS 'Complemento do endereço (sala, andar...).';
COMMENT ON COLUMN cliente.bairro                 IS 'Bairro.';

-- ---------------------------------------------------------------------
-- B4. vw_auditoria — trilha de auditoria legível (RF29, RNF15).
--     Junta o nome do usuário e descobre a EMPRESA e o ESCRITÓRIO de
--     cada evento, para a aplicação filtrar o que cada perfil pode ver:
--       • cliente → o próprio registro;
--       • tabelas com cliente_id (documento, lançamento, conta) → a coluna;
--       • item_lancamento → empresa do lançamento-pai; se o lançamento
--         já foi excluído, busca no próprio log (LATERAL + índice IDX6).
--     campos_alterados lista só as colunas que mudaram num UPDATE.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_auditoria AS
SELECT  la.id,
        la.tabela,
        la.registro_id,
        la.operacao,
        la.ocorrido_em,
        la.usuario_app_id,
        u.nome                                           AS usuario_nome,
        u.perfil                                         AS usuario_perfil,
        emp.cliente_id,
        COALESCE((d.dados->>'escritorio_id')::BIGINT, c.escritorio_id) AS escritorio_id,
        CASE WHEN la.operacao = 'U' THEN ARRAY(
            SELECT n.key FROM jsonb_each(la.dados_novos) n
            WHERE  n.value IS DISTINCT FROM la.dados_anteriores -> n.key
            ORDER  BY n.key) END                         AS campos_alterados,
        la.dados_anteriores,
        la.dados_novos
FROM    log_auditoria la
CROSS JOIN LATERAL (SELECT COALESCE(la.dados_novos, la.dados_anteriores) AS dados) d
CROSS JOIN LATERAL (
        SELECT CASE
                 WHEN la.tabela = 'cliente' THEN la.registro_id
                 WHEN la.tabela = 'item_lancamento' THEN COALESCE(
                      (SELECT l.cliente_id FROM lancamento l
                        WHERE l.id = (d.dados->>'lancamento_id')::BIGINT),
                      (SELECT (COALESCE(x.dados_novos, x.dados_anteriores)->>'cliente_id')::BIGINT
                         FROM log_auditoria x
                        WHERE x.tabela = 'lancamento'
                          AND x.registro_id = (d.dados->>'lancamento_id')::BIGINT
                        LIMIT 1))
                 ELSE (d.dados->>'cliente_id')::BIGINT
               END AS cliente_id) emp
LEFT JOIN usuario u ON u.id = la.usuario_app_id
LEFT JOIN cliente c ON c.id = emp.cliente_id;

COMMENT ON VIEW vw_auditoria IS 'Log de auditoria com usuário, empresa, escritório e colunas alteradas (RF29).';
