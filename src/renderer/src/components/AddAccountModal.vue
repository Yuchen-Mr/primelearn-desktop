<script setup lang="ts">
import { reactive } from 'vue'

defineProps<{ saving: boolean }>()

const emit = defineEmits<{
  close: []
  submit: [payload: { idCard: string; password: string }]
}>()

const form = reactive({ idCard: '', password: '' })

function submit(): void {
  emit('submit', { idCard: form.idCard, password: form.password })
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="modal">
      <header class="modal-head">
        <h2>添加账号</h2>
        <button class="close" type="button" aria-label="关闭" @click="emit('close')">✕</button>
      </header>
      <div class="modal-body">
        <label class="field">
          <span>身份证号</span>
          <input v-model="form.idCard" class="input" type="text" autocomplete="off" />
        </label>
        <label class="field">
          <span>密码</span>
          <input v-model="form.password" class="input" type="password" autocomplete="off" />
        </label>
        <div class="hint">姓名、题库、今日积分由平台返回，不手工填写。</div>
      </div>
      <footer class="modal-foot">
        <button class="btn" type="button" @click="emit('close')">取消</button>
        <button class="btn primary" type="button" :disabled="saving" @click="submit">
          {{ saving ? '校验中…' : '校验并保存' }}
        </button>
      </footer>
    </div>
  </div>
</template>
