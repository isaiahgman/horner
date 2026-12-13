export function Engraving() {
  return (
    <div className="engraving" aria-hidden="true">
      <svg width="0" height="0" aria-hidden="true">
        <filter id="grove-alpha" colorInterpolationFilters="sRGB">
          <feColorMatrix type="luminanceToAlpha" />
        </filter>
      </svg>
      <img src="./olive-grove.webp" width="1100" height="550" alt="" />
    </div>
  );
}
