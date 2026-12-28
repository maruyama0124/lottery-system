"use client";

// 初回登録フォーム。LINE (D-021) と Apple (D-078) で同じ項目を入力させる。
// 本名・学年・性別は LINE・Apple のどちらからも取得できないため入力してもらう。
import { useState } from "react";
import type { FormEvent } from "react";
import { Quasar } from "@/components/quasar";

export interface RegisterValues {
  name: string;
  grade: number;
  gender: "male" | "female";
  is_manager: boolean;
}

interface RegisterFormProps {
  /** 見出しに出す呼びかけ（LINE の表示名など）。なければ「ようこそ」 */
  greetingName?: string | null;
  /** 名前欄の初期値（Apple が初回だけ返す氏名など） */
  initialName?: string;
  /** 送信処理。失敗時はメッセージ付きの Error を投げる */
  onSubmit: (values: RegisterValues) => Promise<void>;
}

export function RegisterForm({ greetingName, initialName = "", onSubmit }: RegisterFormProps) {
  const [name, setName] = useState(initialName);
  const [grade, setGrade] = useState("1");
  const [gender, setGender] = useState<"male" | "female">("male");
  const [isManager, setIsManager] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      await onSubmit({ name, grade: Number(grade), gender, is_manager: isManager });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "登録に失敗しました");
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-brand-50 px-5 py-10">
      <div className="mb-6 text-center">
        <Quasar mood="happy" size={120} className="mx-auto" />
        <p className="mt-3 text-xl font-bold text-brand-700">
          練習抽選bot クエーさん
        </p>
        <p className="mt-2 font-bold text-gray-800">
          {greetingName ? `${greetingName} さん` : "ようこそ"}
        </p>
        <p className="mt-1 text-sm text-gray-500">初回のみ登録をお願いします</p>
      </div>

      <div className="rounded-3xl bg-white p-6 shadow-sm">
        {errorMessage && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm text-red-600">{errorMessage}</p>
          </div>
        )}
        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <label htmlFor="name" className="mb-1.5 block text-sm font-bold text-gray-700">
              名前（本名）
            </label>
            <input
              type="text"
              id="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="山田 太郎"
              className="w-full rounded-2xl border-2 border-gray-200 px-4 py-3.5 text-base focus:border-brand-500 focus:outline-none"
            />
            <p className="mt-1.5 text-xs text-gray-500">
              代表が抽選結果を確認するため、本名で入力してください
            </p>
          </div>

          <div className="mb-4">
            <span className="mb-1.5 block text-sm font-bold text-gray-700">学年</span>
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3"].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGrade(g)}
                  className={`rounded-2xl py-3.5 text-base font-bold transition-colors ${
                    grade === g
                      ? "bg-brand-600 text-white"
                      : "border-2 border-gray-200 text-gray-500"
                  }`}
                >
                  {g}年
                </button>
              ))}
            </div>
          </div>

          <div className="mb-4">
            <span className="mb-1.5 block text-sm font-bold text-gray-700">
              男子 / 女子
            </span>
            <div className="grid grid-cols-2 gap-2">
              {([
                { value: "male", label: "男子" },
                { value: "female", label: "女子" },
              ] as const).map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => setGender(g.value)}
                  className={`rounded-2xl py-3.5 text-base font-bold transition-colors ${
                    gender === g.value
                      ? "bg-brand-600 text-white"
                      : "border-2 border-gray-200 text-gray-500"
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-gray-500">抽選は男女それぞれ別に行われます</p>
          </div>

          <div className="mb-6">
            <button
              type="button"
              onClick={() => setIsManager(!isManager)}
              className={`flex w-full items-center gap-3 rounded-2xl p-4 text-left transition-colors ${
                isManager ? "bg-brand-50" : "bg-gray-50"
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  isManager
                    ? "bg-brand-600 text-white"
                    : "border-2 border-gray-200 text-transparent"
                }`}
              >
                ✓
              </span>
              <span className="text-sm font-bold text-gray-700">マネージャーです</span>
            </button>
          </div>

          <p className="mb-4 text-xs text-gray-500">
            登録後、管理者の承認が済むまでは練習日程の確認と投票はできません。
          </p>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-full bg-brand-600 py-4 text-base font-bold text-white shadow-lg shadow-brand-200 active:scale-[0.98] disabled:opacity-60"
          >
            {isSubmitting ? "登録中..." : "登録する"}
          </button>
        </form>
      </div>
    </div>
  );
}
