// 2026-11-28：面板报错不再显示宿主回包里的中文原文；按错误码与原文映射到十一门语言。
// 用途：宿主错误文案的面板本地化表，与手机 App 无关。
/**
 * 宿主接口给出的错误提示（十一门语言，键集与其余领域表同规矩）。
 *
 * 宿主那边只写中文，面板以前把原文直接弹给用户，英文界面就会冒出一句中文。这里不要求
 * 宿主改成多语言：面板按错误码、再按中文原文认出常见错误，认不出的在中文界面仍显示原文，
 * 在外文界面收成一句通用的「操作失败」——宁可少一点细节，也不让界面夹中文。
 *
 * 映射逻辑在 `lib/api.ts` 的 `localizedError`，这张表只负责文案。
 */
import type { PanelMessages } from './shell.ts'

export const ERRORS: PanelMessages = {
  'zh-Hans': {
    'panel.error.reconnectUnavailable': '当前后台服务不支持主动重连',
    'panel.error.updateUnavailable': '这一版插件被直接挂载，没有可换代的外壳，装完没法就地生效，所以这里不装。无头部署请更新源码后重启。',
    'panel.error.otaUnavailable': '当前宿主不支持调试 OTA',
    'panel.error.badRequest': '请求参数不对，请重试。',
    'panel.error.unknown': '操作失败，请稍后重试。',
  },
  'zh-Hant': {
    'panel.error.reconnectUnavailable': '目前背景服務不支援主動重連',
    'panel.error.updateUnavailable': '這一版外掛被直接掛載，沒有可換代的外殼，裝完沒法就地生效，所以這裡不裝。無頭部署請更新原始碼後重啟。',
    'panel.error.otaUnavailable': '目前宿主不支援除錯 OTA',
    'panel.error.badRequest': '請求參數不對，請重試。',
    'panel.error.unknown': '操作失敗，請稍後重試。',
  },
  en: {
    'panel.error.reconnectUnavailable': 'The background service on this host cannot reconnect on demand.',
    'panel.error.updateUnavailable': 'This build has no replaceable shell, so an update cannot take effect in place and is not installed here. For headless deployments, update the source and restart.',
    'panel.error.otaUnavailable': 'This host does not support debug OTA.',
    'panel.error.badRequest': 'Invalid request. Please try again.',
    'panel.error.unknown': 'The operation failed. Please try again.',
  },
  ja: {
    'panel.error.reconnectUnavailable': 'このホストのバックグラウンドサービスは手動再接続に対応していません。',
    'panel.error.updateUnavailable': 'このビルドには差し替え可能なシェルがないため、更新をその場で適用できません。ここではインストールしません。ヘッドレス環境ではソースを更新して再起動してください。',
    'panel.error.otaUnavailable': 'このホストはデバッグ OTA に対応していません。',
    'panel.error.badRequest': 'リクエストの内容が正しくありません。もう一度お試しください。',
    'panel.error.unknown': '操作に失敗しました。しばらくしてからもう一度お試しください。',
  },
  ko: {
    'panel.error.reconnectUnavailable': '이 호스트의 백그라운드 서비스는 수동 재연결을 지원하지 않습니다.',
    'panel.error.updateUnavailable': '이 빌드에는 교체 가능한 셸이 없어 업데이트를 즉시 적용할 수 없으므로 여기서는 설치하지 않습니다. 헤드리스 배포에서는 소스를 갱신한 뒤 재시작하세요.',
    'panel.error.otaUnavailable': '이 호스트는 디버그 OTA를 지원하지 않습니다.',
    'panel.error.badRequest': '요청 값이 올바르지 않습니다. 다시 시도해 주세요.',
    'panel.error.unknown': '작업이 실패했습니다. 잠시 후 다시 시도해 주세요.',
  },
  de: {
    'panel.error.reconnectUnavailable': 'Der Hintergrunddienst dieses Hosts unterstützt keine manuelle Wiederverbindung.',
    'panel.error.updateUnavailable': 'Dieser Build hat keine austauschbare Shell, daher kann ein Update nicht direkt wirken und wird hier nicht installiert. Bei headless-Installationen aktualisieren Sie die Quellen und starten Sie neu.',
    'panel.error.otaUnavailable': 'Dieser Host unterstützt kein Debug-OTA.',
    'panel.error.badRequest': 'Ungültige Anfrage. Bitte versuchen Sie es erneut.',
    'panel.error.unknown': 'Der Vorgang ist fehlgeschlagen. Bitte versuchen Sie es später erneut.',
  },
  es: {
    'panel.error.reconnectUnavailable': 'El servicio en segundo plano de este equipo no admite la reconexión manual.',
    'panel.error.updateUnavailable': 'Esta compilación no tiene una cáscara sustituible, por lo que la actualización no puede aplicarse aquí. En despliegues sin interfaz, actualice el código y reinicie.',
    'panel.error.otaUnavailable': 'Este equipo no admite OTA de depuración.',
    'panel.error.badRequest': 'Solicitud incorrecta. Inténtelo de nuevo.',
    'panel.error.unknown': 'La operación falló. Inténtelo de nuevo más tarde.',
  },
  fr: {
    'panel.error.reconnectUnavailable': 'Le service en arrière-plan de cet hôte ne prend pas en charge la reconnexion manuelle.',
    'panel.error.updateUnavailable': 'Cette version n\'a pas d\'environnement remplaçable ; la mise à jour ne peut pas être appliquée ici. Pour un déploiement sans interface, mettez à jour les sources et redémarrez.',
    'panel.error.otaUnavailable': 'Cet hôte ne prend pas en charge l\'OTA de débogage.',
    'panel.error.badRequest': 'Requête invalide. Veuillez réessayer.',
    'panel.error.unknown': 'L\'opération a échoué. Veuillez réessayer plus tard.',
  },
  pt: {
    'panel.error.reconnectUnavailable': 'O serviço em segundo plano deste host não permite reconexão manual.',
    'panel.error.updateUnavailable': 'Esta versão não tem um shell substituível, então a atualização não pode ser aplicada aqui. Em instalações sem interface, atualize o código e reinicie.',
    'panel.error.otaUnavailable': 'Este host não oferece suporte a OTA de depuração.',
    'panel.error.badRequest': 'Solicitação inválida. Tente novamente.',
    'panel.error.unknown': 'A operação falhou. Tente novamente mais tarde.',
  },
  ru: {
    'panel.error.reconnectUnavailable': 'Фоновая служба этого хоста не поддерживает переподключение вручную.',
    'panel.error.updateUnavailable': 'В этой сборке нет заменяемой оболочки, поэтому обновление нельзя применить на месте. Для установки без интерфейса обновите исходники и перезапустите.',
    'panel.error.otaUnavailable': 'Этот хост не поддерживает отладочное OTA.',
    'panel.error.badRequest': 'Некорректный запрос. Повторите попытку.',
    'panel.error.unknown': 'Операция не удалась. Повторите попытку позже.',
  },
  tr: {
    'panel.error.reconnectUnavailable': 'Bu ana bilgisayarın arka plan servisi elle yeniden bağlanmayı desteklemiyor.',
    'panel.error.updateUnavailable': 'Bu sürümde değiştirilebilir bir kabuk olmadığından güncelleme yerinde uygulanamaz ve burada kurulmaz. Arayüzsüz kurulumlarda kaynakları güncelleyip yeniden başlatın.',
    'panel.error.otaUnavailable': 'Bu ana bilgisayar hata ayıklama OTA sını desteklemiyor.',
    'panel.error.badRequest': 'Geçersiz istek. Lütfen tekrar deneyin.',
    'panel.error.unknown': 'İşlem başarısız oldu. Lütfen daha sonra tekrar deneyin.',
  },
}
