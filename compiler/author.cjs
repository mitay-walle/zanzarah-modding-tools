'use strict'
// Build native ZanZarah command arrays offline. A mod archive contains JSON only.
function emit(name,arity,args){
 if(args.length!==arity||!args.every(x=>Number.isInteger(x)&&x>=-2147483648&&x<=2147483647))
  throw Error('Invalid arguments for '+name)
 return [name,...args].join('.')
}
function branch(test,yes,no){
 if(!Array.isArray(yes)||(no!==undefined&&!Array.isArray(no)))throw Error('Expected command lists')
 return [test,...yes,...(no?['else',...no]:[]),'endIf']
}
function randomDeck(options){
 if(!Array.isArray(options)||options.length<2||options.length>10)throw Error('Expected 2-10 decks')
 const init=['gotoRandomLabel.'+options.length+'.0']
 for(const [i,{fairy,slot,level,spells=[]}] of options.entries()){
  if(fairy<0||slot<0||slot>4||level<1||level>61)throw Error('Invalid encounter')
  init.push('label.'+i,emit('defaultWizForm',3,[fairy,slot,level]))
  for(const [pos,id] of spells)init.push(emit('spell',3,[slot,pos,id]))
  init.push('goto.10')
 }
 return [...init,'label.10','']
}
module.exports={
 randomDeck,
 ifState:(n,yes,no)=>branch(emit('ifNpcModifierHasValue',1,[n]),yes,no),
 setState:n=>emit('setNpcModifier',3,[-1,-1,n]),
 hasCards:(args,yes,no)=>branch(emit('ifPlayerHasCards',3,args),yes,no),
 reward:(...args)=>emit('givePlayerCards',3,args),
 fight:(...args)=>emit('fight',2,args)
}
