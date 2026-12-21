export default function AiLoader({ text = 'AI is generating your RFP...' }: { text?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 py-20" role="status">
      <div className="w-12 h-12 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />

      <p className="text-gray-600 text-sm">{text}</p>
    </div>
  );
}
