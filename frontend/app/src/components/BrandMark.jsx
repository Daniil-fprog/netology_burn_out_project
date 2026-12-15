export default function BrandMark({ small = false }) {
  return (
    <span className={small ? 'mera-mark mera-mark--small' : 'mera-mark'} aria-hidden="true">
      <i /><i /><i />
    </span>
  );
}
