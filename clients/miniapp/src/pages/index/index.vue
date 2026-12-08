<template>
  <view class="page">
    <view class="eyebrow">PAPERDUCK / 家的日常</view>
    <view class="headline">{{ connected ? snapshot.config.title : '把家的小事，记在这里。' }}</view>
    <view v-if="!connected" class="card">
      <view class="muted">局域网 MVP · 非微信登录。令牌只保存在本页内存中，退出即清除。</view>
      <input v-model="baseUrl" placeholder="服务地址，例如 https://home.example.cn" />
      <input v-model="token" password placeholder="家庭管理令牌" />
      <button :disabled="busy" @click="connect">连接我的家</button>
      <view class="muted">开发工具可使用测试 AppID。在真机／正式版中，请配置备案 HTTPS 请求域名；局域网测试的域名校验设置见 README。</view>
    </view>
    <view v-else>
      <view class="muted">{{ snapshot.date }} · {{ snapshot.ingredients.length }} 份食材 · {{ pending }} 件待办</view>
      <view class="tabs"><button :class="{selected:tab==='ingredients'}" @click="tab='ingredients'">冰箱食材</button><button :class="{selected:tab==='chores'}" @click="tab='chores'">家庭待办</button></view>
      <view v-if="tab==='ingredients'">
        <view v-if="!snapshot.ingredients.length" class="card muted">冰箱空空，添加一份新鲜食材吧。</view>
        <view v-for="item in snapshot.ingredients" :key="item.id" class="card">
          <view class="title">{{item.name}} · {{item.quantity}}{{item.unit}}</view>
          <view class="muted">{{item.location}} · {{item.expires_on}} 到期</view>
          <view v-if="item.expires_on < snapshot.date" class="expired">已过期，请勿食用</view>
          <view class="row"><button class="quiet row-item" :disabled="busy" @click="editIngredient(item)">编辑</button><button class="quiet row-item" :disabled="busy" @click="remove('ingredients',item)">移除</button></view>
        </view>
        <view class="card">
          <view class="title">{{ingredient.id?'编辑食材':'＋ 记下一份食材'}}</view>
          <input v-model="ingredient.name" maxlength="40" placeholder="食材名称" />
          <picker :range="categories" range-key="label" :value="categoryIndex" @change="ingredient.category=categories[Number($event.detail.value)].value"><view class="picker">营养分类：{{categories[categoryIndex].label}} ▾</view></picker>
          <view class="row"><input class="row-item" v-model="ingredient.quantity" type="digit" placeholder="数量" /><input class="row-item" v-model="ingredient.unit" maxlength="8" placeholder="单位" /></view>
          <input v-model="ingredient.location" maxlength="20" placeholder="存放位置" />
          <picker mode="date" :value="ingredient.purchased_on" @change="ingredient.purchased_on=$event.detail.value"><view class="picker">购入：{{ingredient.purchased_on}} ▾</view></picker>
          <picker mode="date" :value="ingredient.expires_on" @change="ingredient.expires_on=$event.detail.value"><view class="picker">到期：{{ingredient.expires_on}} ▾</view></picker>
          <button :disabled="busy" @click="saveIngredient">保存食材</button><button class="quiet" @click="resetIngredient">取消编辑／清空</button>
        </view>
      </view>
      <view v-else>
        <view v-if="!snapshot.chores.length" class="card muted">没有待办，享受家的时光。</view>
        <view v-for="item in snapshot.chores" :key="item.id" class="card">
          <view class="title">{{item.completed?'✓ ':'○ '}}{{item.title}}</view>
          <view class="muted">{{item.assignee}} · {{item.due_on}}{{!item.completed && item.due_on < snapshot.date ? ' · 逾期' : ''}}</view>
          <view class="row"><button class="quiet row-item" :disabled="busy" @click="toggle(item)">{{item.completed?'撤销':'完成'}}</button><button class="quiet row-item" :disabled="busy" @click="editChore(item)">编辑</button><button class="quiet row-item" :disabled="busy" @click="remove('chores',item)">删除</button></view>
        </view>
        <view class="card"><view class="title">{{chore.id?'编辑待办':'＋ 一件家庭小事'}}</view>
          <input v-model="chore.title" maxlength="60" placeholder="待办事项" /><input v-model="chore.assignee" maxlength="20" placeholder="负责人" />
          <picker mode="date" :value="chore.due_on" @change="chore.due_on=$event.detail.value"><view class="picker">截止：{{chore.due_on}} ▾</view></picker>
          <button :disabled="busy" @click="saveChore">保存待办</button><button class="quiet" @click="resetChore">取消编辑／清空</button>
        </view>
      </view>
      <button class="quiet" :disabled="busy" @click="run(load)">刷新数据</button><button class="quiet" @click="disconnect">退出连接</button>
      <view class="muted footnote">设备与显示设置请使用服务自带的 Web 管理页。服务器按家庭时区处理日期。</view>
    </view>
  </view>
</template>
<script setup>
import { ref, reactive, computed } from 'vue'
import { onPullDownRefresh } from '@dcloudio/uni-app'
const baseUrl=ref(''), token=ref(''), connected=ref(false),busy=ref(false),tab=ref('ingredients')
const snapshot=reactive({date:'',config:{title:''},ingredients:[],chores:[]})
const categories=[{value:'vegetable',label:'蔬菜'},{value:'protein',label:'蛋白质'},{value:'grain',label:'谷薯主食'},{value:'fruit',label:'水果'},{value:'dairy',label:'乳制品'},{value:'oil',label:'油脂'},{value:'other',label:'其他'}]
const ingredient=reactive({}),chore=reactive({})
const categoryIndex=computed(()=>Math.max(0,categories.findIndex(c=>c.value===ingredient.category)))
const pending=computed(()=>snapshot.chores.filter(c=>!c.completed).length)
function request(path,method='GET',data) {
  return new Promise((resolve,reject)=>uni.request({
    url:baseUrl.value.trim().replace(/\/$/,'')+'/api'+path,method,data,timeout:15000,
    header:{Authorization:'Bearer '+token.value.trim(),'Content-Type':'application/json'},
    success(response){if(response.statusCode>=200&&response.statusCode<300)resolve(response.data);else reject(new Error(response.statusCode===409?'内容已被修改，请刷新并重新选择编辑，核对后再保存':response.data?.error?.message||'请求失败：'+response.statusCode))},
    fail(error){reject(new Error('无法连接服务，请检查地址、网络和合法域名设置。'+error.errMsg))}
  }))
}
async function run(task) {
  if(busy.value)return
  busy.value=true
  try {await task()} catch(error) {uni.showModal({title:'操作未完成',content:error.message,showCancel:false})}
  finally{busy.value=false}
}
async function load(){Object.assign(snapshot,await request('/dashboard'))}
function resetIngredient(){Object.keys(ingredient).forEach(k=>delete ingredient[k]);Object.assign(ingredient,{name:'',category:'vegetable',quantity:'1',unit:'份',location:'冷藏',purchased_on:snapshot.date,expires_on:snapshot.date})}
function resetChore(){Object.keys(chore).forEach(k=>delete chore[k]);Object.assign(chore,{title:'',assignee:'大家',due_on:snapshot.date,completed:false})}
function connect(){run(async()=>{if(!/^https?:\/\/[^\s/?#]+(?::\d+)?$/.test(baseUrl.value.trim()))throw new Error('请输入完整服务根地址，不含路径或结尾斜杠');await load();connected.value=true;resetIngredient();resetChore()})}
function disconnect(){token.value='';connected.value=false;snapshot.ingredients=[];snapshot.chores=[];resetIngredient();resetChore()}
function editIngredient(item){Object.assign(ingredient,item);uni.showToast({title:'已载入下方编辑区',icon:'none'})}
function editChore(item){Object.assign(chore,item);uni.showToast({title:'已载入下方编辑区',icon:'none'})}
function saveIngredient(){run(async()=>{const {id,...body}=ingredient;body.quantity=Number(body.quantity);await request('/ingredients'+(id?'/'+id:''),id?'PUT':'POST',body);await load();resetIngredient();uni.showToast({title:'食材已保存'})})}
function saveChore(){run(async()=>{const {id,...body}=chore;await request('/chores'+(id?'/'+id:''),id?'PUT':'POST',body);await load();resetChore();uni.showToast({title:'待办已保存'})})}
function toggle(item){run(async()=>{const {id,...body}=item;await request('/chores/'+id,'PUT',{...body,completed:!body.completed});await load()})}
function remove(collection,item){uni.showModal({title:'确认移除？',content:'此操作不可撤销',success(result){if(result.confirm)run(async()=>{await request('/'+collection+'/'+item.id+'?version='+item.version,'DELETE');await load();if(collection==='ingredients'&&ingredient.id===item.id)resetIngredient();if(collection==='chores'&&chore.id===item.id)resetChore()})}})}
onPullDownRefresh(async()=>{try{if(connected.value)await run(load)}finally{uni.stopPullDownRefresh()}})
</script>
<style scoped>
.page{padding:40rpx 30rpx}.eyebrow{font-size:20rpx;letter-spacing:4rpx;color:#768471}.headline{font-size:46rpx;line-height:1.5;font-weight:600;margin:25rpx 0}.title{font-size:31rpx;font-weight:600;margin-bottom:12rpx;word-break:break-all}.tabs,.row{display:flex;gap:16rpx}.row-item{flex:1;min-width:0}.tabs button{flex:1;background:#e8ecdf;color:#64745f}.tabs button.selected{background:#2d5b49;color:white}.quiet{background:#eff1e8;color:#52664d}.picker{padding:20rpx 0;font-size:26rpx;border-bottom:1px solid #e6e8de}.expired{color:#a44732;font-size:25rpx;margin-top:10rpx}.footnote{text-align:center;margin:30rpx 0}
</style>
