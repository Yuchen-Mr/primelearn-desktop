<script setup lang="ts">
import type { DetailView } from '../view-types'

defineProps<{ view: DetailView | null }>()
</script>

<template>
  <aside class="detail">
    <template v-if="view">
      <div class="detail-head">
        <div class="who">
          <div class="name">{{ view.name }}</div>
          <div class="sub">{{ view.idCardMasked }}</div>
        </div>
        <span class="pill" :class="view.status.cls">
          <span class="dot"></span>{{ view.status.text }}
        </span>
      </div>
      <div class="detail-body">
        <template v-if="view.hasRuntime">
          <p class="section-label">本场剩余挂机</p>
          <div class="countdown">
            {{ view.countdownText }}<small>{{ view.countdownHint }}</small>
          </div>
          <div class="bar"><i :style="{ width: `${view.barPercent}%` }"></i></div>
          <div class="bar-label">
            <span>{{ view.stageLine }}</span>
            <span>{{ view.sessionLine }}</span>
          </div>

          <div class="divider"></div>

          <p class="section-label">本次考试</p>
          <dl class="exam-kv">
            <dt>类型</dt>
            <dd>{{ view.examTypeText }}</dd>
            <dt>会话</dt>
            <dd>{{ view.ksmxidMasked || '—' }}</dd>
            <dt>题库</dt>
            <dd>{{ view.bankName || '—' }}</dd>
            <dt>今日</dt>
            <dd>{{ view.scoreToday }} / {{ view.totalMax }}</dd>
            <dt>对账</dt>
            <dd :class="{ warn: view.reconciliationWarn }">{{ view.reconciliation }}</dd>
          </dl>

          <div class="divider"></div>

          <p class="section-label">阶段</p>
          <div class="steps">
            <div
              v-for="step in view.steps"
              :key="step.key"
              class="step"
              :class="step.cls"
              :title="step.title"
            >
              <span class="node">{{ step.node }}</span>
              <span class="t">{{ step.label }}</span>
            </div>
          </div>
          <p v-if="view.runtimeMessage" class="hint">{{ view.runtimeMessage }}</p>
        </template>
        <template v-else>
          <div class="section-label">账号信息</div>
          <div class="kv">
            <span>最后校验</span><b>{{ view.lastLoginText }}</b>
          </div>
          <div class="kv">
            <span>最近结果</span><b>{{ view.lastResult }}</b>
          </div>
          <div class="kv kv-id">
            <span>平台用户 ID</span><b :title="view.userId">{{ view.userId }}</b>
          </div>
          <div class="kv">
            <span>进度更新</span><b>{{ view.progressTime }}</b>
          </div>
          <div class="hint">今日运行时会显示倒计时、场次与阶段进度。</div>
        </template>
      </div>
    </template>
    <div v-else class="detail-empty">选择左侧账号查看详情</div>
  </aside>
</template>
