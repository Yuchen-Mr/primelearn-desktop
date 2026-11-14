<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'

const props = defineProps<{ saving: boolean; error?: string }>()

const emit = defineEmits<{
  close: []
  submit: [payload: { idCard: string; password: string }]
}>()

const form = reactive({ idCard: '', password: '' })
const showPassword = ref(false)
const touched = reactive({ idCard: false, password: false })

/** 三步：1 填写 → 2 校验（授权 + 平台登录）→ 3 完成。 */
const step = computed(() => (props.saving ? 2 : 1))

const idCardError = computed(() => {
  const value = form.idCard.trim()
  if (!value) {
    return '请填写身份证号'
  }
  if (!/^\d{15}$/.test(value) && !/^\d{17}[\dXx]$/.test(value)) {
    return '格式不正确，应为 15 或 18 位（末位可为 X）'
  }
  return ''
})

const passwordError = computed(() => (form.password ? '' : '请填写平台密码'))

const errors = computed(() =>
  [
    { id: 'idcard', label: '身份证号', message: idCardError.value },
    { id: 'pwd', label: '密码', message: passwordError.value }
  ].filter((item) => item.message)
)

const hasError = computed(() => errors.value.length > 0)

watch(
  () => props.error,
  (value) => {
    if (value) {
      touched.idCard = true
      touched.password = true
    }
  }
)

function submit(): void {
  touched.idCard = true
  touched.password = true
  if (hasError.value) {
    return
  }
  emit('submit', { idCard: form.idCard.trim(), password: form.password })
}

function focusField(id: string): void {
  document.getElementById(id)?.focus()
}
</script>

<template>
  <div class="overlay">
    <div class="modal add-modal" role="dialog" aria-modal="true" aria-labelledby="add-title">
      <header class="modal-head">
        <div>
          <h2 id="add-title">添加账号</h2>
        </div>
        <button
          class="close"
          type="button"
          aria-label="关闭"
          :disabled="props.saving"
          @click="emit('close')"
        >
          ✕
        </button>
      </header>

      <div class="modal-body">
        <!-- 步骤条 -->
        <ol class="steps-bar" aria-label="添加账号步骤">
          <li class="step-item" :class="{ done: step > 1, active: step === 1 }">
            <span class="step-dot">1</span>填写信息
          </li>
          <li class="step-line" aria-hidden="true"></li>
          <li class="step-item" :class="{ active: step === 2 }">
            <span class="step-dot">2</span>授权与登录校验
          </li>
          <li class="step-line" aria-hidden="true"></li>
          <li class="step-item" :class="{ pending: step < 3 }">
            <span class="step-dot">3</span>保存
          </li>
        </ol>

        <!-- 错误摘要 -->
        <div
          v-if="touched.idCard && errors.length"
          class="error-summary"
          role="alert"
          tabindex="-1"
        >
          <h3>有 {{ errors.length }} 处需要修正</h3>
          <button
            v-for="item in errors"
            :key="item.id"
            type="button"
            class="error-link"
            @click="focusField(item.id)"
          >
            {{ item.label }}：{{ item.message }}
          </button>
        </div>

        <div class="form-grid">
          <div class="field">
            <label for="idcard">身份证号</label>
            <input
              id="idcard"
              v-model="form.idCard"
              class="input mono"
              name="idCard"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              placeholder="例如 610524199412261251…"
              :aria-invalid="touched.idCard && !!idCardError"
              :aria-describedby="idCardError && touched.idCard ? 'idcard-error' : undefined"
              @blur="touched.idCard = true"
            />
            <p v-if="touched.idCard && idCardError" id="idcard-error" class="field-error">
              {{ idCardError }}
            </p>
          </div>

          <div class="field">
            <label for="pwd">平台密码</label>
            <div class="input-wrap">
              <input
                id="pwd"
                v-model="form.password"
                class="input"
                name="password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="off"
                placeholder="请输入平台登录密码…"
                :aria-invalid="touched.password && !!passwordError"
                :aria-describedby="passwordError && touched.password ? 'pwd-error' : undefined"
                @blur="touched.password = true"
              />
              <button
                class="toggle-vis"
                type="button"
                :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                @click="showPassword = !showPassword"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  aria-hidden="true"
                >
                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"></path>
                  <circle cx="12" cy="12" r="2.5"></circle>
                </svg>
              </button>
            </div>
            <p v-if="touched.password && passwordError" id="pwd-error" class="field-error">
              {{ passwordError }}
            </p>
          </div>
        </div>

        <p v-if="props.error" class="submit-error">{{ props.error }}</p>

        <p class="hint">提交后先校验授权，再探测平台登录；任一步失败都不会保存账号。</p>
      </div>

      <footer class="modal-foot">
        <span class="foot-note">{{ props.saving ? '正在校验授权与平台登录…' : '' }}</span>
        <button class="btn ghost" type="button" :disabled="props.saving" @click="emit('close')">
          取消
        </button>
        <button
          class="btn primary"
          type="button"
          :disabled="props.saving"
          :aria-busy="props.saving"
          @click="submit"
        >
          {{ props.saving ? '校验中…' : '校验并保存' }}
        </button>
      </footer>
    </div>
  </div>
</template>
