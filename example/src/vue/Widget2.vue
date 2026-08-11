<template>
  <div class="widget">
    <span>{{ label }}</span>
  </div>
</template>
<script>
export default {
  name: 'Widget2',
  props: ['label'],
  data() {
    return {
      count: 0,
      visible: true,
    };
  },
  methods: {
    increment() {
      this.count += 1;
    },
  },
};
</script>
