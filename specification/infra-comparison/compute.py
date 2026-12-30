"""インフラ移行案の比較を YAML の値から計算し、Markdown の表を出す。

実行 (specification/ で):
    docker compose run --rm mkdocs python infra-comparison/compute.py > infra-comparison/results.md

計算式 (依頼書 7章):
    月の CPU 時間 (時間)   = 月のリクエスト数 × 1回の CPU 時間 (ms) ÷ 3,600,000
    月のメモリ (GB時間)    = 月のリクエスト数 × 1回の処理時間 (ms) ÷ 3,600,000 × メモリ (GB)
    使用率                 = 使用量 ÷ 上限
    月額                   = 固定費 + 込みの量を超えた分の料金
判定: 50%以下 余裕あり / 70%以下 注意 / 70%超 対策が必要 / 値がない 不明
1回ごとの上限 (CPU 時間・外部への要求) は、中央値ではなく最も重い処理 (抽選) で判定する。
"""
from pathlib import Path

import yaml

HERE = Path(__file__).parent
candidates = yaml.safe_load((HERE / "candidates.yaml").read_text())
measurements = yaml.safe_load((HERE / "measurements.yaml").read_text())
workloads = yaml.safe_load((HERE / "workloads.yaml").read_text())

# ---- 推定に使う仮定 (すべて kind: estimated。実測が入ったら measurements.yaml の値に置き換える) ----
ASSUME = {
    # 往復時間 (ms)。A は本番の実測 (問い合わせ1回 約70ms)。東京どうしは 2ms と仮定
    "db_rtt_ms": {"A": 71.5, "B": 2, "C": 2, "D": 2, "E-free": 2, "E-paid": 2},
    # Python に対する JavaScript の CPU 時間の比 (抽選の計算の実測 0.4 / 1.2 から)
    "js_cpu_ratio": 0.4 / 1.2,
    # 代表の全結果の取得の問い合わせ回数 (実測)
    "full_results_queries": 7,
    # 接続を使う前の確認 (pool_pre_ping) の往復。A の実測 577ms ≒ (7+1) × 71.5ms + CPU で説明できる
    "pre_ping_round_trips": 1,
    # 規模の大きい月の最大日のリクエスト数を、今の最大日 1,900件から人数比で見積もる
    "peak_day_per_member": 1900 / 120,
}
ASSUMPTION_NOTES = [
    "東京どうし (B・C・D・E と Supabase 東京) の DB の往復は 2ms と仮定した。E は Worker が東京の近くで動く場合 (Smart Placement など) で、そうでなければ A と同じく約70ms になり得る",
    "C・D はフロントエンドの関数も東京 (hnd1) に移す前提。A・B・E は今のシンガポール (sin1) のまま",
    "全結果の取得の目安は (問い合わせ7回 + 接続の確認1回) × 往復時間 + CPU 時間。A に当てはめると 578ms で、本番の実測 577ms とほぼ一致する。利用者から Vercel までと、Vercel からバックエンドまでの通信は含まない",
    "JavaScript の1回の CPU 時間は、Python の値に抽選の計算での比 (1/3) を掛けた推定",
    "抽選は月2回 (男女) として、月の CPU 時間に足す。m1000 の抽選は1,000人の値で多めに見積もる",
    "Vercel の画面の表示がすでに使っている CPU・メモリ・呼び出し回数は未確認のため含めていない (分かったら足す)",
]


def find(cid: str, op: str, env: str | None = None) -> dict | None:
    for m in measurements:
        if m["candidate_id"] == cid and m["operation"] == op and (env is None or m["environment"] == env):
            return m
    return None


def cpu_per_request(c: dict) -> tuple[float, str]:
    base = find("A", "api_request")["cpu_ms"]["median"]
    if c["runtime"] == "python":
        return base, "推定" if c["id"] != "A" else "推定 (本番の CPU とログから)"
    return round(base * ASSUME["js_cpu_ratio"], 2), "推定"


def lottery_cpu(c: dict, members: int) -> tuple[float | None, str]:
    impl = "A" if c["runtime"] == "python" else "D"
    op = {60: "lottery_60", 150: "lottery_150", 1000: "lottery_1000"}.get(members)
    m = find(impl, op) if op else None
    if m and m["cpu_ms"]["median"] is not None:
        return m["cpu_ms"]["median"], "実測 (手元)"
    py = find("A", op) if op else None
    if py and impl == "D":
        return round(py["cpu_ms"]["median"] * ASSUME["js_cpu_ratio"], 2), "推定"
    return None, "不明"


def judge(rate: float | None) -> str:
    if rate is None:
        return "不明"
    return "余裕あり" if rate <= 0.5 else "注意" if rate <= 0.7 else "対策が必要"


def fmt_rate(rate: float | None) -> str:
    return "—" if rate is None else f"{rate * 100:.1f}%"


def evaluate(c: dict, w: dict) -> dict:
    lim = c["limits"]
    req_m = w["requests_per_month"]
    peak_day = w["peak_requests_per_day"] or round(w["members"] * ASSUME["peak_day_per_member"])
    cpu_ms, cpu_kind = cpu_per_request(c)
    lot_ms, lot_kind = lottery_cpu(c, w["lottery_members"])
    rtt = ASSUME["db_rtt_ms"][c["id"]]
    full_results_ms = round((ASSUME["full_results_queries"] + ASSUME["pre_ping_round_trips"]) * rtt + cpu_ms, 1)
    if c["id"] == "A":
        full_results_ms = find("A", "get_full_results", "production")["total_ms"]["median"]
    # 1回の処理時間の平均の目安: 問い合わせ4回 + CPU (メモリの GB時間の計算に使う)
    avg_duration_ms = 4 * rtt + cpu_ms

    rows = []  # (上限の名前, 使用量の表示, 使用率)
    month_cpu_ms = req_m * cpu_ms + 2 * (lot_ms or 0)
    if lim["cpu_hours_per_month"]:
        hours = month_cpu_ms / 3_600_000
        rows.append(("月の CPU 時間", f"{hours:.3f} / {lim['cpu_hours_per_month']} 時間", hours / lim["cpu_hours_per_month"]))
    if lim["memory_gb_hours_per_month"]:
        gbh = req_m * avg_duration_ms / 3_600_000 * c["instance"]["memory_mb"] / 1024
        rows.append(("月のメモリ", f"{gbh:.2f} / {lim['memory_gb_hours_per_month']} GB時間", gbh / lim["memory_gb_hours_per_month"]))
    if lim["requests_per_month"]:
        rows.append(("月のリクエスト数", f"{req_m:,} / {lim['requests_per_month']:,}", req_m / lim["requests_per_month"]))
    if lim["requests_per_day"]:
        rows.append(("1日のリクエスト数 (最大の日)", f"{peak_day:,} / {lim['requests_per_day']:,}", peak_day / lim["requests_per_day"]))
    if lim["cpu_ms_per_request"]:
        rate = None if lot_ms is None else lot_ms / lim["cpu_ms_per_request"]
        rows.append(("1回の CPU 時間 (抽選)", f"{lot_ms} / {lim['cpu_ms_per_request']} ms ({lot_kind})", rate))
    if lim["external_requests_per_run"]:
        rows.append(("1回の外部への要求 (DB の問い合わせ)", f"{ASSUME['full_results_queries']} / {lim['external_requests_per_run']} (抽選の実行は未測定)",
                     ASSUME["full_results_queries"] / lim["external_requests_per_run"]))
    if c["instance"]["cpu_cores"]:
        cores = w["peak_requests_per_hour"] * cpu_ms / 1000 / 3600
        label = "最も混んだ1時間の CPU" + (" (保証量に対して)" if c["instance"].get("burst_balance_initial_sec") else "")
        rows.append((label, f"{cores:.4f} / {c['instance']['cpu_cores']} コア", cores / c["instance"]["cpu_cores"]))
    if c["instance"].get("burst_balance_initial_sec") and lot_ms is not None:
        # 抽選の1回は貯めた分を使って 100% で動く。起動直後の貯め (いちばん少ない) で判定する
        burst_ms = c["instance"]["burst_balance_initial_sec"] * 1000
        rows.append(("抽選1回の CPU (起動直後の貯めに対して)", f"{lot_ms} / {burst_ms} ms ({lot_kind})", lot_ms / burst_ms))

    cost = c["monthly_fixed_usd"]
    cost_note = ""
    if c.get("free_credit_usd_per_month"):
        net = max(0.0, cost - c["free_credit_usd_per_month"])
        cost_note = f" (毎月の ${c['free_credit_usd_per_month']} 枠で ${net:.2f})"
    if c["id"] == "E-paid":
        inc, over = c["included"], c["overage_usd"]
        cost += max(0, req_m - inc["requests_per_month"]) / 1e6 * over["per_million_requests"]
        cost += max(0, month_cpu_ms - inc["cpu_ms_per_month"]) / 1e6 * over["per_million_cpu_ms"]
    known = [r for r in rows if r[2] is not None]
    worst = max(known, key=lambda r: r[2]) if known else None
    unknown = [r[0] for r in rows if r[2] is None]
    return {"cost": cost, "cost_note": cost_note, "rows": rows, "worst": worst, "unknown": unknown, "full_results_ms": full_results_ms,
            "cpu_ms": cpu_ms, "cpu_kind": cpu_kind}


def main() -> None:
    out = ["<!-- compute.py で生成。手で書き換えない -->", ""]
    out.append("前提 (推定に使った仮定):")
    out.append("")
    out += [f"- {n}" for n in ASSUMPTION_NOTES]
    out.append("")
    base_full = find("A", "get_full_results", "production")["total_ms"]["median"]
    for w in workloads:
        out.append(f"#### 規模: {w['id']}（部員 {w['members']}人・月 {w['requests_per_month']:,}件）")
        out.append("")
        out.append("| 案 | 月額 | 最も厳しい上限 | 使用率 | 判定 | 全結果の取得 (サーバー内) | 現状との差 |")
        out.append("|---|---|---|---|---|---|---|")
        for c in candidates:
            r = evaluate(c, w)
            worst = r["worst"]
            verdict = judge(worst[2] if worst else None)
            if r["unknown"] and verdict == "余裕あり":
                verdict = "余裕あり (一部不明)"
            kind = "実測" if c["id"] == "A" else "推定"
            diff = r["full_results_ms"] - base_full
            out.append(
                f"| {c['id']} {c['name']} | ${r['cost']:.2f}{r['cost_note']} | {worst[0] if worst else '—'} | "
                f"{fmt_rate(worst[2]) if worst else '—'} | {verdict} | {r['full_results_ms']}ms ({kind}) | "
                f"{'—' if c['id'] == 'A' else f'{diff:+.0f}ms'} |"
            )
        out.append("")
        out.append("<details><summary>上限ごとの使用率</summary>")
        out.append("")
        out.append("| 案 | 上限 | 使用量 | 使用率 | 判定 |")
        out.append("|---|---|---|---|---|")
        for c in candidates:
            for name, used, rate in evaluate(c, w)["rows"]:
                out.append(f"| {c['id']} | {name} | {used} | {fmt_rate(rate)} | {judge(rate)} |")
        out.append("")
        out.append("</details>")
        out.append("")
    print("\n".join(out))


if __name__ == "__main__":
    main()
