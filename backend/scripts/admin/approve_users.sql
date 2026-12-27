-- D-077: 新規登録者の承認。管理者が DB で実行する（アプリに承認の画面・API はない）。
--
-- 1. 承認待ちの一覧を確認する
--    SELECT id, name, grade, gender, is_manager, created_at
--    FROM users WHERE is_approved IS FALSE AND is_deleted IS FALSE ORDER BY created_at;
--
-- 2. 本人であることを確認したうえで、対象のユーザーIDを書き換えて下を実行する。
DO $$
DECLARE
    target_ids text[] := ARRAY['対象のユーザーID'];
    updated integer;
BEGIN
    IF cardinality(target_ids) = 0 THEN
        RAISE EXCEPTION 'ユーザーIDを指定してください';
    END IF;

    UPDATE users SET is_approved = TRUE, updated_at = now()
    WHERE id = ANY(target_ids) AND is_deleted IS FALSE AND is_approved IS FALSE;
    GET DIAGNOSTICS updated = ROW_COUNT;

    IF updated <> cardinality(target_ids) THEN
        RAISE EXCEPTION '不明・退会済み・承認済み・重複のユーザーIDがあります (更新予定 %, 該当 %)',
            cardinality(target_ids), updated;
    END IF;
END $$;
