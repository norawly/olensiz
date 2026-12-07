/**
 * Единственный файл конфигурации игры.
 * Всё, что владелец проекта может захотеть поменять, — здесь.
 */

export const CONFIG = {
  /** API того же домена, обслуживается Cloudflare Worker. */
  LEADERBOARD_ENDPOINT: '/api/v1',

  /** Сколько строк показывать в компактной таблице на стартовом экране. */
  LEADERBOARD_PREVIEW_N: 7,

  /** Сколько строк отдавать в полноэкранном оверлее. */
  LEADERBOARD_FULL_N: 100,

  /** Язык по умолчанию. Сайт ВСЕГДА стартует на казахском. */
  DEFAULT_LOCALE: 'kk',
  LOCALES: ['kk', 'ru'],

  /** Путь к собранному каталогу (scripts/build-catalog.mjs). */
  CATALOG_URL: new URL('../data/tracks.json', import.meta.url).href,

  /**
   * Сколько вариантов показывать в выпадающем списке поиска.
   * Было 8, и у плодовитого артиста половина песен не помещалась: игрок
   * набирал имя и не находил нужную. Список скроллится, места хватает.
   */
  SEARCH_RESULTS: 20,

  /** Таймаут загрузки одного трека перед заменой на другой из того же тира. */
  TRACK_LOAD_TIMEOUT_MS: 12000,

  /** Ключи localStorage. */
  OFFSET_CACHE_KEY: 'olensiz:offsets:v2',
  LOCALE_KEY: 'olensiz:locale',
  LOCALE_SEEN_KEY: 'olensiz:locale-hint-seen',
  /** Сыгранные треки — чтобы не повторялись (блок I3). */
  HISTORY_KEY: 'olensiz:played:v1',
  /** Потолок истории: ~600 треков в каталоге, двойной запас и не больше. */
  HISTORY_LIMIT: 1200,
  /** Имя игрока подставляется в следующий раз само (блок H3). */
  NICK_KEY: 'olensiz:nick',
  /** Выбранный режим подачи (блок B1). */
  MODE_KEY: 'olensiz:mode',
  /** Возраст и жанры: человек не должен настраивать игру заново после F5. */
  FILTERS_KEY: 'olensiz:filters',
  /** Публичная ссылка на игру — подставляется в текст шеринга. */
  SHARE_URL: 'https://olensiz.zhengisbay.com',
};
