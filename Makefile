# よく使う検証・起動のコマンド。リポジトリの一番上で `make <名前>` と打つ
# コミットとプッシュは中身を確かめてから手で打つため、ここには入れない
.PHONY: help up down logs test front-check docs-check docs-hash check deploy

BACKEND = docker compose -f backend/docker-compose.yaml
# PATH に fly がなければ、インストーラーの置き場所を使う
FLY = $(shell command -v fly || echo $(HOME)/.fly/bin/fly)
DOCS = docker compose -f specification/docker-compose.yaml run --rm mkdocs

help: ## 使えるコマンドの一覧
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-12s %s\n", $$1, $$2}'

up: ## バックエンド (API と Postgres) を起動
	$(BACKEND) up -d

down: ## バックエンドを停止
	$(BACKEND) down

logs: ## バックエンドのログを流し続ける
	$(BACKEND) logs -f api

test: ## バックエンドのテスト (pytest)
	$(BACKEND) exec -T api pytest -q

front-check: ## フロントの型チェックと結果画面のテスト
	cd frontend && npx tsc --noEmit && npm run test:results

docs-check: ## 設計書の同期チェックと strict ビルド
	$(DOCS) python scripts/sync_checker.py check
	$(DOCS) mkdocs build --strict

docs-hash: ## 設計書の同期ハッシュを更新
	$(DOCS) python scripts/sync_checker.py update-hashes

check: test front-check docs-check ## コミット前の確認をまとめて実行

deploy: ## バックエンドを Fly.io にデプロイ
	cd backend && $(FLY) deploy --ha=false
