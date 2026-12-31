// iPadOS reports itself as a Mac with a touch screen.
export function isPhoneOrTablet() {
  const { userAgent = "", maxTouchPoints = 0 } = navigator;
  return /Android|iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1);
}
