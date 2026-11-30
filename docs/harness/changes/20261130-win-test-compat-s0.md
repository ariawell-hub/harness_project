# 변경 조각: 20261130-win-test-compat-s0

## CHANGELOG

- Windows 네이티브에서 실패하던 하네스 테스트 4건을 같은 값·같은 단언 그대로 돌게 고쳤다(Issue #286, 테스트 코드만). `changes-collect` 테스트의 시험용 리포가 `core.longpaths`를 켜고, `record` 테스트는 Windows에서 명령줄 상한을 넘는 인자만 파일로 넘겨 같은 프로세스에서 `process.argv`를 채운 뒤 `harness.ts`를 불러오고, `selftest` 테스트가 만든 스크립트는 `pathToFileURL`로 import한다
