const bar = "bg-stone-800 rounded animate-pulse";

export default function ProfileSkeleton() {
  return (
    <div className="flex flex-col items-center gap-4 my-8 p-4 w-full max-w-md mx-auto">
      <div className="flex flex-col items-center gap-2">
        <div className="rounded-full bg-stone-800 animate-pulse w-[100px] h-[100px]" />
        <div className={`h-6 w-32 ${bar}`} />
      </div>
      <div className="w-full m-6">
        <div className={`h-5 w-24 mx-auto mb-2 ${bar}`} />
        <div className="border rounded-lg p-4 mx-4">
          {[0, 1].map((row) => (
            <div key={row} className={`flex flex-row justify-between ${row === 0 ? "mb-2" : ""}`}>
              <div className={`h-4 w-20 ${bar}`} />
              <div className={`h-4 w-16 ${bar}`} />
            </div>
          ))}
        </div>
      </div>
      <div className="w-full m-6">
        <div className={`h-5 w-24 mx-auto mb-2 ${bar}`} />
        <div className="border rounded-lg p-4 mx-4">
          <div className={`h-4 w-32 mb-2 ${bar}`} />
          <div className={`h-4 w-32 ${bar}`} />
        </div>
      </div>
      <div className={`h-10 w-32 m-6 ${bar}`} />
    </div>
  );
}
