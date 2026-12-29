// 開発者向けの PC 画面。管理画面のスマホ幅の枠と下部タブバーは使わない
export default function DevLayout({ children }: { children: React.ReactNode }) {
  return <div className="theme-admin min-h-screen bg-gray-50">{children}</div>;
}
