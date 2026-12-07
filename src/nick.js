const PROFANITY = [
  'хуй', 'хуе', 'хуё', 'пизд', 'ебат', 'ебал', 'ебан', 'ебуч', 'еблан',
  'бляд', 'блять', 'сука', 'мудак', 'мудил', 'гандон', 'пидор', 'пидар',
  'залуп', 'дроч', 'манда', 'ублюд', 'шлюх', 'нахуй', 'похуй',
  'котак', 'котақ', 'амжырт', 'амшелек', 'сiкт', 'сікт', 'енең', 'енен',
  'fuck', 'shit', 'bitch', 'cunt', 'dick', 'nigg', 'asshole', 'whore',
];

/** Ник: чистим управляющие символы, режем длину, глушим formula injection. */
export function sanitizeNick(raw) {
  let s = String(raw || '')
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  // Google Sheets трактует ведущие = + - @ как формулу.
  s = s.replace(/^[=+\-@]+/, '');
  return s.trim();
}

/** Есть ли в нике мат. Сравнение по «свёрнутой» строке, чтобы обойти л33t. */
export function hasProfanity(nick) {
  // Порядок важен: цифры-подмены разворачиваем ДО того, как выкинуть
  // всё небуквенное, иначе «b1tch» терял бы единицу и проходил фильтр.
  const flat = String(nick || '')
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-zЀ-ӿ]/g, '');
  return PROFANITY.some((w) => flat.includes(w));
}
