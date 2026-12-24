// Những thứ máy chủ phòng và trình duyệt cùng dùng.

/** Mã phòng: 6 ký tự, bỏ các chữ dễ đọc nhầm (0 O 1 I L). */
export const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const CODE = new RegExp(`^[${LETTERS}]{6}$`)

/** Lý do đóng đường truyền. */
export const CLOSE = {
  /** Vào lại từ cửa sổ khác. */
  replaced: 4000,
  /** Mã này đã có chủ phòng khác. */
  taken: 4001,
  full: 4003,
  /** Không có phòng mang mã này. */
  missing: 4004,
  abuse: 4008,
  /** Tự rời phòng. */
  leave: 4100,
} as const
