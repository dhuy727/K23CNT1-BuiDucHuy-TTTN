class ApiError extends Error {
  constructor(statusCode, message, isOperational = true, stack = '', extra = null) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = typeof isOperational === 'boolean' ? isOperational : true;

    // Hỗ trợ truyền object { code, details } ở tham số thứ 3 hoặc thứ 5
    const meta = (typeof isOperational === 'object' && isOperational !== null) ? isOperational : extra;
    if (meta && typeof meta === 'object') {
      if (meta.code) this.code = meta.code;
      if (meta.details !== undefined) this.details = meta.details;
    }

    if (stack) {
      this.stack = stack;
    } else {
      Error.captureStackTrace(this, this.constructor);
    }
  }
}

module.exports = ApiError;
