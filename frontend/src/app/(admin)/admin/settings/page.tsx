// 旧「設定」画面。代表権限の付与とメンバーの削除はメンバー管理 (/admin/members) に移した (D-080)。
// 以前のリンクやブックマークから開かれた場合に備えて転送する。
import { redirect } from "next/navigation";

export default function AdminSettingsPage() {
  redirect("/admin/members");
}
