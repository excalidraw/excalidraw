export const BOARD_ICONS = [
  ..."📋📝📌📁📚📖💡🎯🚀⭐🔥✅📅📊📈🧠💼💰🛒🏠🎨🎬🎵🎮🔧🐞🔒🌐💬🎓🧪🌱",
];

/** Puts the icon in front of the name, replacing the previous one. Picking the
 * current icon again removes it. */
export const toggleBoardIcon = (name: string, icon: string) => {
  const current = BOARD_ICONS.find((i) => name.startsWith(i));
  // some keyboards add an invisible variation selector after the emoji
  const text = current
    ? name
        .slice(current.length)
        .replace(/^\uFE0F/, "")
        .trim()
    : name;
  return current === icon ? text : `${icon} ${text}`;
};
