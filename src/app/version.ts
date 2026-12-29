/** 앱 버전 (package.json의 version과 맞춘다) */
export const APP_VERSION = "3.0.0";

export function appVersionLabel(version: string = APP_VERSION): string {
  return `그림자 인형극 스튜디오 v${version}`;
}
