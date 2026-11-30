const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Vui lòng nhập họ và tên'],
      trim: true,
      maxlength: [100, 'Họ tên không được vượt quá 100 ký tự']
    },
    email: {
      type: String,
      required: [true, 'Vui lòng nhập địa chỉ email'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        'Vui lòng nhập định dạng email hợp lệ'
      ]
    },
    password: {
      type: String,
      required: [true, 'Vui lòng nhập mật khẩu'],
      minlength: [8, 'Mật khẩu phải có ít nhất 8 ký tự'],
      select: false // Mặc định không trả về password trong query
    },
    role: {
      type: String,
      enum: ['user', 'admin'],
      default: 'user'
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    isActive: {
      type: Boolean,
      default: true
    },
    isEmailVerified: {
      type: Boolean,
      default: false
    },
    emailVerifyToken: {
      type: String,
      select: false
    },
    emailVerifyExpires: {
      type: Date,
      select: false
    },
    emailVerifyAttempts: {
      type: Number,
      default: 0,
      select: false
    },
    // Chỉ lưu hash để refresh token không bị lộ nếu database bị truy cập trái phép.
    refreshTokenHash: {
      type: String,
      default: null,
      select: false
    },
    passwordResetTokenHash: {
      type: String,
      select: false
    },
    passwordResetExpires: {
      type: Date,
      select: false
    },
    lastLoginAt: {
      type: Date
    },
    subscription: {
      plan: {
        type: String,
        enum: ['free', 'pro'],
        default: 'free'
      },
      status: {
        type: String,
        enum: ['active', 'expired', 'cancelled'],
        default: 'active'
      },
      billingCycle: {
        type: String,
        enum: ['none', 'monthly', 'yearly', 'custom'],
        default: 'none'
      },
      startedAt: {
        type: Date,
        default: null
      },
      expiresAt: {
        type: Date,
        default: null
      },
      expiringSoonNotifiedAt: {
        type: Date,
        default: null
      },
      expiredNotifiedAt: {
        type: Date,
        default: null
      }
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

userSchema.index({ 'subscription.plan': 1, 'subscription.expiresAt': 1 });

// Đảm bảo tài khoản Admin luôn mặc định ở gói Pro không giới hạn thời gian
userSchema.pre('save', function (next) {
  if (this.role === 'admin') {
    if (!this.subscription) {
      this.subscription = {};
    }
    this.subscription.plan = 'pro';
    this.subscription.status = 'active';
    this.subscription.billingCycle = 'custom';
    this.subscription.expiresAt = null;
  }
  next();
});

// Mã hóa mật khẩu trước khi lưu vào database
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) {
    return next();
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// So sánh mật khẩu người dùng nhập vào với mật khẩu đã băm
userSchema.methods.comparePassword = async function (candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

// Loại bỏ các trường nhạy cảm khi chuyển thành JSON
userSchema.methods.toJSON = function () {
  const userObject = this.toObject();
  delete userObject.password;
  delete userObject.refreshToken;
  delete userObject.refreshTokenHash;
  delete userObject.emailVerifyToken;
  delete userObject.emailVerifyExpires;
  delete userObject.emailVerifyAttempts;
  delete userObject.passwordResetTokenHash;
  delete userObject.passwordResetExpires;
  return userObject;
};

const User = mongoose.model('User', userSchema);

module.exports = User;
